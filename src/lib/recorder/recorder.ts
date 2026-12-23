"use client";
import { CHUNK_MS, PART_BYTE_CAP, TARGET_BITS_PER_SECOND, pickMimeType, secondsLeft } from "./mime";
import { runningClock } from "../format";
import { AWAY_REPORT_MS, HOLD_LIMIT_MS, missingMs, saveAwayResult } from "./away";
import { QuietDetector, levelDb, warnWindowMs } from "./quiet";
import { patchSession, putChunk, putSession, type LocalSession } from "./store";

export type RecorderView = {
  recording: boolean;
  paused: boolean;
  /** The phone has switched the microphone off (locked, a call, Siri). The recording waits and carries on when it is back. */
  held: boolean;
  /** Milliseconds actually recorded so far, not counting time spent paused. */
  activeMs: number;
  /** When activeMs was measured, so a ticking clock can add the time since. */
  at: number;
  startedAt: number;
  bytes: number; // bytes in the current part
  totalBytes: number;
  part: number;
  secondsLeft: number | null;
  wakeLock: "on" | "off" | "unsupported";
  notice: string | null;
  /** Seconds until the recording stops itself for lack of talking, shown only in the last stretch. Null otherwise. */
  quietStopIn: number | null;
  /** Whether the stop-when-quiet setting is on and the phone can hear well enough to use it. */
  quietWatch: "on" | "off" | "unavailable";
};

export type EndReason = "stopped" | "interrupted" | "quiet";

type Part = { session: LocalSession; recorder: MediaRecorder; startedAt: number; seq: number; bytes: number; writes: Promise<void>; activeBefore: number; runStart: number | null };

/**
 * Records the microphone into on-phone storage, one chunk every few seconds.
 * If the app dies, everything up to the last chunk is still on the phone.
 */
export class Recorder {
  private stream: MediaStream | null = null;
  private part: Part | null = null;
  private wake: WakeLockSentinel | null = null;
  private firstStartedAt = 0;
  private totalBytes = 0;
  private notice: string | null = null;
  private finished: string[] = [];
  private stopping = false;
  private paused = false;
  /** When the phone switched the microphone off, while it is off. */
  private heldAt: number | null = null;
  private pulse: ReturnType<typeof setInterval> | null = null;
  private lastChunkAt = 0;
  /** Set while the app is out of sight, and until what was recorded meanwhile has been worked out. */
  private away: { hiddenAt: number; from: number; bytes: number; bytesPerMs: number; heldMs: number; backAt: number | null; resumedAt: number } | null = null;
  /** Recorded time in parts that are already finished. */
  private earlierMs = 0;
  private audio: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private quiet: QuietDetector | null = null;
  private quietTimer: ReturnType<typeof setInterval> | null = null;
  private lastHeard = 0;
  private quietStopIn: number | null = null;

  private partMs(p: Part): number {
    return p.activeBefore + (p.runStart === null ? 0 : Date.now() - p.runStart);
  }

  constructor(
    private userId: string,
    private onView: (v: RecorderView) => void,
    private onEnded: (sessionIds: string[], reason: EndReason) => void,
    private cap = PART_BYTE_CAP,
    /** Stop by itself after this long with nobody talking. 0 switches it off. */
    private quietStopMs = 0,
  ) {}

  /** Sends the current state to whoever is listening. */
  report(): void { this.emit(); }

  private emit() {
    const p = this.part;
    this.onView({
      recording: !!p && !this.stopping,
      paused: !!p && this.paused,
      held: !!p && this.heldAt !== null,
      activeMs: this.earlierMs + (p ? this.partMs(p) : 0),
      at: Date.now(),
      startedAt: this.firstStartedAt,
      bytes: p?.bytes ?? 0,
      totalBytes: this.totalBytes,
      part: p?.session.part ?? 1,
      secondsLeft: p ? secondsLeft(p.bytes, this.partMs(p), this.cap) : null,
      wakeLock: !("wakeLock" in navigator) ? "unsupported" : this.wake && !this.wake.released ? "on" : "off",
      notice: this.notice,
      quietStopIn: this.quietStopIn,
      quietWatch: !this.quietStopMs ? "off" : this.analyser && this.audio?.state === "running" ? "on" : "unavailable",
    });
  }

  /** True while a part is open, including during a roll from one part to the next. */
  get active(): boolean {
    return this.part !== null;
  }

  async start(): Promise<void> {
    try {
      await this.begin();
    } catch (err) {
      // A start that fails part-way must not leave the microphone open or listeners behind.
      document.removeEventListener("visibilitychange", this.onVisibility);
      this.stopPulse();
      this.stopListening();
      this.stream?.getTracks().forEach((t) => t.stop());
      this.stream = null;
      await this.wake?.release().catch(() => {});
      this.wake = null;
      throw err;
    }
  }

  private async begin(): Promise<void> {
    // The sound meter's audio engine is made here, still inside the tap that started the recording:
    // iPhone only lets it run when it is created in response to a tap.
    if (this.quietStopMs > 0) {
      try {
        const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        this.audio = Ctx ? new Ctx() : null;
      } catch {
        this.audio = null;
      }
    }
    // Low-bitrate mono keeps an hour near 22 MB. The real rate is measured, not assumed.
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    const track = this.stream.getAudioTracks()[0];
    track.addEventListener("ended", () => void this.stop("interrupted"));
    // Locking the phone, a call or Siri can mute the track. That is a wait, not an end.
    track.addEventListener("mute", () => this.hold());
    track.addEventListener("unmute", () => this.release());
    document.addEventListener("visibilitychange", this.onVisibility);
    this.firstStartedAt = Date.now();
    await this.startPart(1);
    this.pulse = setInterval(this.onPulse, 1000);
    if (track.muted) this.hold();
    await this.acquireWakeLock();
    this.listen();
    this.emit();
  }

  /** Measures the sound level ten times a second (short words fall between slower checks), to stop the recording once the room has stayed quiet long enough. */
  private listen() {
    if (!this.audio || !this.stream) return;
    try {
      const source = this.audio.createMediaStreamSource(this.stream);
      this.analyser = this.audio.createAnalyser();
      this.analyser.fftSize = 2048;
      source.connect(this.analyser);
    } catch {
      this.analyser = null;
      return;
    }
    if (this.audio.state !== "running") void this.audio.resume().catch(() => {}).then(() => this.emit());
    const samples = new Float32Array(this.analyser.fftSize);
    this.quiet = new QuietDetector(Date.now());
    this.lastHeard = Date.now();
    this.quietTimer = setInterval(() => {
      const now = Date.now();
      const since = now - this.lastHeard;
      this.lastHeard = now;
      if (!this.analyser || !this.quiet || this.paused || this.heldAt !== null || this.stopping || !this.part) return;
      // The app was asleep: that time was not listened to, so it is not quiet time.
      if (since > 5000) this.quiet.reset(now);
      // A sleeping audio engine gives no real measurement, which never counts as quiet.
      const running = this.audio?.state === "running";
      if (running) this.analyser.getFloatTimeDomainData(samples);
      this.quiet.hear(running ? levelDb(samples) : null, now, since);
      const left = this.quietStopMs - this.quiet.quietMs(now);
      const warn = left <= warnWindowMs(this.quietStopMs) ? Math.max(0, Math.ceil(left / 1000)) : null;
      if (warn !== this.quietStopIn) { this.quietStopIn = warn; this.emit(); }
      if (left <= 0) void this.stop("quiet");
    }, 100);
  }

  private stopListening() {
    if (this.quietTimer) clearInterval(this.quietTimer);
    this.quietTimer = null;
    this.analyser = null;
    this.quiet = null;
    this.quietStopIn = null;
    void this.audio?.close().catch(() => {});
    this.audio = null;
  }

  /** The owner is still there: start the quiet count again. */
  keepGoing(): void {
    this.quiet?.reset(Date.now());
    this.quietStopIn = null;
    this.emit();
  }

  /** Starts or stops the counting and the recorder together. They run only when neither the owner nor the phone has paused them. */
  private apply() {
    const p = this.part;
    if (!p || this.stopping) return;
    const run = !this.paused && this.heldAt === null;
    if (run === (p.runStart !== null)) return;
    if (run) {
      if (p.recorder.state === "paused") p.recorder.resume();
      p.runStart = Date.now();
      // Time spent paused is not quiet time: the count starts again.
      this.quiet?.reset(Date.now());
      this.quietStopIn = null;
      // A part that filled up during the pause rolls over now, while recording.
      if (p.bytes > this.cap) void this.roll();
    } else {
      this.quietStopIn = null;
      this.flush();
      if (p.recorder.state === "recording") p.recorder.pause();
      p.activeBefore = this.partMs(p);
      p.runStart = null;
    }
  }

  /** Writes what has been said so far to the phone's storage now, instead of at the next chunk. */
  private flush() {
    try { if (this.part?.recorder.state === "recording") this.part.recorder.requestData(); } catch { /* the next chunk will carry it */ }
  }

  private hold() {
    if (this.heldAt !== null || !this.part || this.stopping) return;
    this.heldAt = Date.now();
    this.apply();
    this.notice = "The phone has switched the microphone off. Recording carries on by itself when it is back.";
    this.emit();
  }

  private release() {
    if (this.heldAt === null) return;
    const ms = Date.now() - this.heldAt;
    if (ms >= HOLD_LIMIT_MS) return void this.stop("interrupted");
    this.heldAt = null;
    this.notice = null;
    if (this.away) { this.away.heldMs += ms; this.away.resumedAt = Date.now(); }
    this.apply();
    this.emit();
  }

  /** Once a second: a change the phone did not announce, a wait that has gone on too long, and the result of an absence. */
  private onPulse = () => {
    const track = this.stream?.getAudioTracks()[0];
    if (!this.part || this.stopping || !track) return;
    // Started without a tap, the sound meter is let in only once the microphone is on.
    if (this.audio?.state === "suspended") void this.audio.resume().then(() => this.emit()).catch(() => {});
    if (this.heldAt !== null) {
      if (!track.muted) this.release();
      else if (Date.now() - this.heldAt >= HOLD_LIMIT_MS) void this.stop("interrupted");
      return;
    }
    this.settleAway();
  };

  private stopPulse() {
    if (this.pulse) clearInterval(this.pulse);
    this.pulse = null;
    this.heldAt = null;
    this.away = null;
  }

  private onVisibility = () => {
    const p = this.part;
    if (!p || this.stopping) return;
    const now = Date.now();
    if (document.visibilityState !== "visible") {
      // The phone may suspend the app at any moment from here, so nothing is left waiting in memory.
      this.flush();
      // Locked again before the last absence was worked out: the two are measured together.
      if (this.away) this.away.backAt = null;
      else if (!this.paused) {
        // Audio received so far covers everything up to the last piece, or up to the last pause if that is later.
        const from = Math.max(this.lastChunkAt, p.runStart ?? now, p.startedAt);
        const ms = this.partMs(p) - (now - from);
        const measured = ms > 2 * CHUNK_MS && p.bytes > 0 ? p.bytes / ms : TARGET_BITS_PER_SECOND / 8000;
        this.away = { hiddenAt: now, from, bytes: this.totalBytes, bytesPerMs: measured, heldMs: 0, backAt: null, resumedAt: 0 };
      }
      return;
    }
    const track = this.stream?.getAudioTracks()[0];
    if (!track || track.readyState === "ended" || p.recorder.state === "inactive") return void this.stop("interrupted");
    if (this.away) this.away.backAt ??= now;
    if (this.heldAt !== null && !track.muted) this.release();
    this.flush();
    // The sound meter's engine is put to sleep with the app.
    if (this.audio && this.audio.state !== "running") void this.audio.resume().catch(() => {});
    void this.acquireWakeLock().then(() => this.emit());
  };

  /** Back again: works out from the audio itself how much of the absence was recorded, corrects the clock and says so. */
  private settleAway() {
    const a = this.away;
    const p = this.part;
    if (!a || !p || a.backAt === null || this.paused) return;
    const now = Date.now();
    // Pieces recorded meanwhile arrive in a burst just after waking: wait for them, and for one from after the return.
    const settledFrom = Math.max(a.backAt, a.resumedAt);
    if (now - settledFrom < 1500 || this.lastChunkAt < settledFrom) return;
    this.away = null;
    const gone = a.backAt - a.hiddenAt;
    const lost = Math.max(missingMs(this.lastChunkAt - a.from, this.totalBytes - a.bytes, a.bytesPerMs), a.heldMs >= 3000 ? a.heldMs : 0);
    // Waiting time was never counted. Time the app spent asleep was.
    if (p.runStart !== null) p.runStart = Math.min(now, p.runStart + Math.max(0, lost - a.heldMs));
    if (lost >= HOLD_LIMIT_MS) return void this.stop("interrupted");
    if (gone >= AWAY_REPORT_MS) {
      saveAwayResult(lost ? "lost" : "kept");
      this.notice = lost
        ? `The phone switched the microphone off while you were away: about ${runningClock(lost)} was not recorded. It is recording again.`
        : `Recording carried on while you were away (${runningClock(gone)}).`;
    }
    this.emit();
  }

  private async acquireWakeLock() {
    if (!("wakeLock" in navigator) || (this.wake && !this.wake.released)) return;
    try {
      this.wake = await navigator.wakeLock.request("screen");
      this.wake.addEventListener("release", () => this.emit());
    } catch {
      this.wake = null;
    }
  }

  private async startPart(partNumber: number) {
    const mimeType = pickMimeType((t) => MediaRecorder.isTypeSupported(t));
    const recorder = new MediaRecorder(this.stream!, { mimeType, audioBitsPerSecond: TARGET_BITS_PER_SECOND });
    const session: LocalSession = {
      id: crypto.randomUUID(),
      userId: this.userId,
      startedAt: new Date().toISOString(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      mimeType: (recorder.mimeType || mimeType || "audio/mp4").split(";")[0],
      part: partNumber,
      bytes: 0,
      chunks: 0,
      lastChunkAt: Date.now(),
      durationMs: null,
      state: "recording",
    };
    await putSession(session);
    const part: Part = { session, recorder, startedAt: Date.now(), seq: 0, bytes: 0, writes: Promise.resolve(), activeBefore: 0, runStart: Date.now() };
    recorder.ondataavailable = (e) => {
      if (!e.data.size) return;
      const seq = part.seq++;
      part.bytes += e.data.size;
      this.lastChunkAt = Date.now();
      this.totalBytes += e.data.size;
      part.writes = part.writes.then(() => putChunk(session.id, seq, e.data)).catch(() => {
        this.notice = "Could not save to the phone's storage. Stop and upload now.";
      });
      this.emit();
      // One file must stay under the storage cap, so a long recording rolls into a new part.
      // Never while paused: a new part would start recording while the screen says Paused. It rolls on resume instead.
      if (part.bytes > this.cap && this.part === part && !this.stopping && part.runStart !== null) void this.roll();
    };
    recorder.start(CHUNK_MS);
    this.part = part;
  }

  private async finishPart(part: Part): Promise<void> {
    await new Promise<void>((resolve) => {
      if (part.recorder.state === "inactive") return resolve();
      part.recorder.addEventListener("stop", () => resolve(), { once: true });
      try { part.recorder.stop(); } catch { resolve(); }
      setTimeout(resolve, 4000);
    });
    await new Promise((r) => setTimeout(r, 50)); // let the last dataavailable land
    await part.writes;
    const recorded = this.partMs(part);
    part.activeBefore = recorded;
    part.runStart = null;
    this.earlierMs += recorded;
    await patchSession(part.session.id, { state: "stopped", durationMs: recorded });
    this.finished.push(part.session.id);
  }

  private async roll() {
    const old = this.part!;
    await this.startPart(old.session.part + 1);
    this.apply(); // a pause that came while the new part was being opened
    this.notice = `Part ${old.session.part} was full, so recording continued in part ${old.session.part + 1}.`;
    await this.finishPart(old);
    this.onEnded([old.session.id], "stopped");
    this.finished = this.finished.filter((id) => id !== old.session.id);
    this.emit();
  }

  /** Pauses without ending the recording. What was said so far is flushed to the phone's storage first. */
  pause(): void {
    const p = this.part;
    if (!p || this.paused || this.stopping || p.recorder.state === "inactive") return;
    this.paused = true;
    this.away = null;
    this.apply();
    this.emit();
  }

  resume(): void {
    const p = this.part;
    if (!p || !this.paused || this.stopping) return;
    this.paused = false;
    this.apply();
    void this.acquireWakeLock().then(() => this.emit());
    this.emit();
  }

  async stop(reason: EndReason = "stopped"): Promise<void> {
    if (this.stopping || !this.part) return;
    this.stopping = true;
    this.emit();
    const part = this.part;
    await this.finishPart(part);
    if (reason === "interrupted") await patchSession(part.session.id, { note: "Stopped by an interruption. Everything up to that moment was saved." });
    if (reason === "quiet") await patchSession(part.session.id, { note: `Stopped by itself after ${minutesLabel(this.quietStopMs)} with no talking.` });
    this.stopPulse();
    this.stopListening();
    this.part = null;
    this.paused = false;
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.stream?.getTracks().forEach((t) => t.stop());
    await this.wake?.release().catch(() => {});
    this.wake = null;
    this.stopping = false;
    this.emit();
    this.onEnded(this.finished.splice(0), reason);
  }
}

export function minutesLabel(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} second${s === 1 ? "" : "s"}`;
  const m = Math.round(s / 60);
  return `${m} minute${m === 1 ? "" : "s"}`;
}
