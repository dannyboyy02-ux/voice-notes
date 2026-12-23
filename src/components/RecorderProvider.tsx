"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { readQuietMinutes } from "@/lib/recorder/quiet";
import { Recorder, minutesLabel, type EndReason, type RecorderView } from "@/lib/recorder/recorder";
import { SafariEnd } from "@/lib/recorder/link";
import { LockBand } from "@/lib/recorder/lock-band";
import { hasNativeRecorder, NativeRecorder, type NativeStatus } from "@/lib/recorder/native";
import { audioKind, importProblem, importStartedAt } from "@/lib/import";
import { deleteSession, getSession, listSessions, putChunk, putSession, type LocalSession } from "@/lib/recorder/store";
import { holdRecordingLock, onTabMessage, passLink, recordingElsewhere, whileUploading } from "@/lib/recorder/tabs";
import { uploadSession } from "@/lib/recorder/upload";
import { askedToRecord, linkFrom, openSafari, recordsInSafari } from "@/lib/client/safari";
import { useSafariRecording } from "./useSafariRecording";
import { useLive } from "@/lib/client/use-live";

type RecorderApi = {
  view: RecorderView | null;
  recording: boolean;
  paused: boolean;
  /** True from the tap on the microphone until the recording has fully finished saving. */
  engaged: boolean;
  /** True while another tab of the app is recording. Null until that is known. */
  elsewhere: boolean | null;
  error: string;
  /** Something worth saying that is not an error, such as a recording too short to keep. Cleared when the next one starts. */
  notice: string;
  start: () => Promise<void>;
  /** True when recording was handed to Safari and Safari did not open. */
  safariFailed: boolean;
  /** Opened by the Home Screen app to record: starting by itself, or in need of a tap after all. */
  handed: "no" | "starting" | "tap";
  /** The recording fills the screen. Closed, it carries on as a strip above the bottom bar. */
  filling: boolean;
  setOpen: (open: boolean) => void;
  /** How loud it is right now, 0 to 1. Null when that is not known here (paused, or recorded in Safari). */
  level: () => number | null;
  /** Puts away the message on screen. */
  dismiss: () => void;
  /** Records in this window from now on, without going to Safari. */
  startHere: () => Promise<void>;
  pause: () => void;
  /** Answers the quiet warning: the recording carries on and the quiet count starts again. */
  keepGoing: () => void;
  resume: () => void;
  stop: () => Promise<void>;
  /** Recordings still on this phone, and how far each upload has got. */
  local: LocalSession[];
  progress: Record<string, number>;
  upload: (id: string) => Promise<void>;
  refreshLocal: () => Promise<void>;
  /** Takes an audio file made elsewhere and sends it through the same upload and processing. Returns why not, if it cannot. With a folder, the recording is filed there. */
  importFile: (file: File, folderId?: string) => Promise<string | null>;
  /** Goes up whenever an upload finishes or fails, so screens know to reload their lists. */
  changed: number;
};

const Ctx = createContext<RecorderApi | null>(null);
export function useRecorder(): RecorderApi {
  const api = useContext(Ctx);
  if (!api) throw new Error("useRecorder outside RecorderProvider");
  return api;
}

/**
 * One tap on the microphone starts a recording, so a stray tap will sometimes start one. Anything stopped
 * within this long cannot hold a spoken thought, and is dropped instead of becoming an empty conversation.
 */
export const SHORTEST_KEPT_MS = 2000;

/** How long a picked audio file runs, if the phone can tell without decoding all of it. */
function audioDurationMs(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    const finish = (ms: number | null) => { clearTimeout(timer); URL.revokeObjectURL(url); resolve(ms); };
    const timer = setTimeout(() => finish(null), 4000);
    audio.preload = "metadata";
    audio.onloadedmetadata = () => finish(Number.isFinite(audio.duration) && audio.duration > 0 ? Math.round(audio.duration * 1000) : null);
    audio.onerror = () => finish(null);
    audio.src = url;
  });
}

/** Owns the recorder, so the tab bar can control it and a recording carries on whichever screen is showing. */
export default function RecorderProvider({ userId, children }: { userId: string; children: React.ReactNode }) {
  const recorder = useRef<Recorder | NativeRecorder | null>(null);
  const uploading = useRef(new Map<string, Promise<void>>());
  const [view, setView] = useState<RecorderView | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [local, setLocal] = useState<LocalSession[]>([]);
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [changed, setChanged] = useState(0);
  const [engaged, setEngaged] = useState(false);
  const [elsewhere, setElsewhere] = useState<boolean | null>(null);
  const elsewhereNow = useRef(false);
  const [safariFailed, setSafariFailed] = useState(false);
  const [handed, setHanded] = useState<"no" | "starting" | "tap">("no");
  const stayHere = useRef(false);
  const arrived = useCallback(() => setChanged((n) => n + 1), []);
  const { remote, handOver, ask, forget } = useSafariRecording(setNotice, arrived);
  /** In Safari: the link to the app that opened this tab. */
  const appLink = useRef<SafariEnd | null>(null);
  const [open, setOpen] = useState(false);
  const band = useRef<LockBand | null>(null);
  const safariCheck = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const refreshLocal = useCallback(async () => {
    const other = await recordingElsewhere();
    const sessions = await listSessions().catch(() => []);
    elsewhereNow.current = other;
    setElsewhere(other);
    setLocal(sessions);
  }, []);

  const upload = useCallback((id: string): Promise<void> => {
    const running = uploading.current.get(id);
    if (running) return running;
    const send = (async () => {
      try {
        await whileUploading(id, () => uploadSession(id, (f) => setProgress((p) => ({ ...p, [id]: f }))));
      } catch {
        // The session keeps its audio and shows the reason with an Upload button.
      } finally {
        uploading.current.delete(id);
        await refreshLocal();
        setChanged((n) => n + 1);
      }
    })();
    uploading.current.set(id, send);
    return send;
  }, [refreshLocal]);

  const importFile = useCallback(async (file: File, folderId?: string): Promise<string | null> => {
    const problem = importProblem(file);
    if (problem) return problem;
    try {
      const id = crypto.randomUUID();
      // Stored on the phone first, exactly like a recording, so a dropped connection resumes instead of losing it.
      await putSession({
        id, userId, startedAt: importStartedAt(file.lastModified, Date.now()),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, mimeType: audioKind(file.name, file.type)!,
        part: 1, bytes: 0, chunks: 0, lastChunkAt: Date.now(), durationMs: await audioDurationMs(file),
        state: "stopped", note: `Imported: ${file.name}`,
        ...(folderId ? { folderId } : {}),
      });
      await putChunk(id, 0, file);
      await refreshLocal();
      void upload(id);
      return null;
    } catch (e) {
      return `Could not import: ${(e as Error).message}`;
    }
  }, [userId, refreshLocal, upload]);

  // On open: finished recordings that never uploaded are sent now. Unfinished ones wait for a tap on Recover.
  useEffect(() => {
    let live = true;
    (async () => {
      await refreshLocal();
      const sessions = await listSessions().catch(() => []);
      if (!live) return;
      for (const s of sessions) if (s.state === "stopped" || s.state === "uploading") void upload(s.id);
    })();
    const onOnline = () => listSessions().then((all) => all.filter((s) => s.state === "stopped").forEach((s) => void upload(s.id)));
    window.addEventListener("online", onOnline);
    return () => { live = false; window.removeEventListener("online", onOnline); };
  }, [upload, refreshLocal]);

  // While another tab records, follow it. Once it has finished, see its upload through from here as well:
  // whichever tab gets there first does the work, and this one then knows to reload its lists.
  const follow = useCallback(async () => {
    const was = elsewhereNow.current;
    await refreshLocal();
    if (!was || elsewhereNow.current) return;
    setNotice("");
    for (const s of await listSessions().catch(() => [])) if (s.state !== "recording") void upload(s.id);
    setChanged((n) => n + 1);
  }, [refreshLocal, upload]);
  useLive(follow, elsewhere ? 2000 : null);

  const linkTo = useCallback((id: string) => {
    appLink.current?.close();
    appLink.current = new SafariEnd(id, (what) => void recorder.current?.[what]());
  }, []);
  useEffect(() => () => appLink.current?.close(), []);
  useEffect(() => onTabMessage(
    () => void recorder.current?.stop(),
    (id) => { const r = recorder.current; if (r) { linkTo(id); r.report(); } },
  ), [linkTo]);

  // Safari opening puts this app in the background. If that has not happened soon after the tap, it did not open.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState !== "hidden") return;
      clearTimeout(safariCheck.current);
      setSafariFailed(false);
    };
    document.addEventListener("visibilitychange", onHide);
    return () => { document.removeEventListener("visibilitychange", onHide); clearTimeout(safariCheck.current); };
  }, []);

  /** Answers whether a recording is now running. With `attach`, takes up the one the iPhone app already has. */
  const begin = useCallback(async (attach = false): Promise<boolean> => {
    // One recorder at a time: a tap while the last recording is still saving is ignored.
    if (recorder.current) return false;
    // iPhone gives the microphone to one tab at a time, so starting here would cut the other recording off.
    if (elsewhereNow.current) {
      setNotice("Already recording in another tab.");
      return false;
    }
    setError("");
    setNotice("");
    setSafariFailed(false);
    if (recordsInSafari() && !stayHere.current) {
      openSafari(handOver());
      setOpen(true); // so the recording fills the screen on coming back
      clearTimeout(safariCheck.current);
      safariCheck.current = setTimeout(() => setSafariFailed(true), 3000);
      return false;
    }
    setEngaged(true);
    if (!attach) setOpen(true);
    const native = hasNativeRecorder();
    const lockBand = new LockBand({ pause: () => recorder.current?.pause(), resume: () => recorder.current?.resume() });
    band.current?.end(); // one still up while the last recording is being sent
    band.current = lockBand;
    if (!native) lockBand.begin(); // the iPhone app has a band of its own
    const letGo = holdRecordingLock();
    // Updates are accepted only from the recorder that is current, so a late message from a
    // recording that has just ended can never disturb the next one.
    // Read at the start of each recording, so a change in Settings applies to the next one.
    const quietMs = readQuietMinutes() * 60_000;
    const onView = (v: RecorderView) => {
      if (recorder.current !== r) return;
      setView(v);
      if (v.recording) {
        lockBand.show(v);
        appLink.current?.tell({ kind: "recording", view: v });
        return;
      }
      setOpen(false);
      if (appLink.current) lockBand.saving();
      else lockBand.end();
    };
    /** Resolves once everything has been sent, or could not be. */
    const onEnded = async (ids: string[], reason: EndReason): Promise<void> => {
      const ended = !r.active && recorder.current === r;
      if (ended && reason === "quiet") setNotice(`Saved. Recording ended after ${minutesLabel(quietMs)} of silence.`);
      if (ended && reason === "interrupted") setNotice("Saved. The microphone was cut off, so the recording ended there.");
      if (ended) {
        recorder.current = null;
        setEngaged(false);
      }
      let keep = ids;
      // The whole recording, in one part, over almost as soon as it began: a stray tap, not a thought.
      if (ended && ids.length === 1) {
        const s = await getSession(ids[0]).catch(() => undefined);
        if (s && s.part === 1 && s.durationMs !== null && s.durationMs < SHORTEST_KEPT_MS) {
          await deleteSession(s.id).catch(() => {});
          keep = [];
          setNotice("Under 2 seconds, so nothing was saved.");
        }
      }
      const sent = keep.map((id) => upload(id));
      if (ended && keep.length) appLink.current?.tell({ kind: "sending" });
      // Other tabs look at what is left on the phone from here on, so a stray tap is already gone by now.
      if (ended) letGo();
      await refreshLocal();
      setChanged((n) => n + 1);
      if (!ended) return;
      await Promise.all(sent);
      const left = await Promise.all(keep.map((id) => getSession(id).catch(() => undefined)));
      if (!recorder.current) appLink.current?.tell({ kind: left.some(Boolean) ? "unsent" : "done" });
      lockBand.end();
    };
    const r: Recorder | NativeRecorder = native ? new NativeRecorder(userId, onView, onEnded, quietMs) : new Recorder(userId, onView, onEnded, undefined, quietMs);
    recorder.current = r;
    try {
      await (attach && r instanceof NativeRecorder ? r.attach() : r.start());
      return true;
    } catch (e) {
      lockBand.end();
      letGo();
      if (recorder.current === r) recorder.current = null;
      setEngaged(false);
      setOpen(false);
      if (attach) return false;
      const name = (e as Error).name;
      setError(name === "NotAllowedError" ? "The microphone is not allowed. Turn it on in Settings > Voice Notes." : `Could not start: ${(e as Error).message}`);
      return false;
    }
  }, [userId, refreshLocal, upload, handOver]);
  const start = useCallback(async () => { setHanded("no"); await begin(); }, [begin]);

  // The iPhone app records by itself. It reports here, and has this page collect and send what was finished on the lock screen.
  useEffect(() => {
    if (!hasNativeRecorder()) return;
    const w = window as unknown as { voiceNotes?: { heard: (s: NativeStatus) => void; collect: () => Promise<void> } };
    const native = () => (recorder.current instanceof NativeRecorder ? recorder.current : null);
    const takeUp = async () => { if (!recorder.current && await NativeRecorder.waiting()) await begin(true); };
    w.voiceNotes = {
      heard: (s) => { if (native()) native()!.heard(s); else if (s.phase !== "idle") void takeUp(); },
      // The app keeps iPhone from stopping this page until the recording has been sent.
      collect: async () => { await (native() ? native()!.collect().catch(() => {}) : takeUp()); },
    };
    void takeUp().catch(() => {});
    return () => { delete w.voiceNotes; };
  }, [begin]);

  // Safari opened by the Home Screen app: the tap on the microphone was made there, so start at once.
  useEffect(() => {
    if (!askedToRecord(window.location.search, Date.now()) || recordsInSafari()) return;
    const go = async () => {
      if (document.visibilityState !== "visible") return;
      document.removeEventListener("visibilitychange", go);
      // Used once: reloading this tab must never start another recording.
      const id = linkFrom(window.location.hash);
      window.history.replaceState(null, "", window.location.pathname);
      await refreshLocal(); // is another tab already recording?
      if (elsewhereNow.current) {
        if (id) passLink(id);
        return;
      }
      if (id) linkTo(id);
      setHanded("starting");
      setOpen(true);
      const running = await begin();
      if (!running) { setError(""); setOpen(true); }
      setHanded(running ? "no" : "tap");
    };
    document.addEventListener("visibilitychange", go);
    void go();
    return () => document.removeEventListener("visibilitychange", go);
  }, [begin, refreshLocal, linkTo]);

  const startHere = useCallback(async () => { stayHere.current = true; forget(); await start(); }, [start, forget]);

  // The recorder lets go of itself when it has finished saving (see above), whether it was stopped here or by an interruption.
  const stop = useCallback(async () => { await recorder.current?.stop(); }, []);
  const pause = useCallback(() => recorder.current?.pause(), []);
  const resume = useCallback(() => recorder.current?.resume(), []);
  const keepGoing = useCallback(() => recorder.current?.keepGoing(), []);
  const level = useCallback(() => recorder.current?.level() ?? null, []);
  const dismiss = useCallback(() => { setError(""); setNotice(""); setSafariFailed(false); }, []);

  // A recording in Safari looks and works here just like one made here.
  const shown = remote ?? view;
  const controls = remote
    ? { stop: async () => ask("stop"), pause: () => ask("pause"), resume: () => ask("resume"), keepGoing: () => ask("keepGoing") }
    : { stop, pause, resume, keepGoing };
  const active = shown?.recording ?? false;

  return (
    <Ctx.Provider value={{ view: shown, recording: active, paused: shown?.paused ?? false, engaged: engaged || !!remote, filling: open && (active || engaged || !!remote || handed !== "no"), setOpen, level, dismiss, elsewhere, error, notice, start, safariFailed, handed, startHere, ...controls, local, progress, upload, refreshLocal, importFile, changed }}>
      {children}
    </Ctx.Provider>
  );
}
