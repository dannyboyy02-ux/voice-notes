"use client";

import { useCallback, useEffect, useState } from "react";
import { useLive } from "@/lib/client/use-live";
import { isHomeScreenApp } from "@/lib/client/standalone";
import { useApp } from "@/components/AppShell";
import { useRecorder } from "@/components/RecorderProvider";
import ElsewhereCard from "@/components/ElsewhereCard";
import ConversationList, { CONVERSATION_COLUMNS, type ConversationRow } from "@/components/ConversationList";
import { useRecordedMs } from "@/components/TabBar";
import { duration, megabytes, runningClock } from "@/lib/format";
import { readAwayResult } from "@/lib/recorder/away";
import { recordingElsewhere } from "@/lib/recorder/tabs";
import { deleteSession, patchSession, type LocalSession } from "@/lib/recorder/store";

const AWAY_HINT = {
  kept: "Recording carries on when this phone is locked or another app is open.",
  lost: "Locking this phone turns the microphone off. The recording waits until you come back.",
  // Seen on the owner's iPhone: the same recording that is cut off here carries on when the app runs in Safari.
  homeScreen: "Keep this screen open while you record. To record with the phone locked, use Voice Notes in Safari (see Settings > About).",
  unknown: "You can lock the phone. If iPhone turns the microphone off, the recording waits until you come back.",
};

function awayHint(): string {
  const result = readAwayResult();
  return AWAY_HINT[result !== "kept" && isHomeScreenApp() ? "homeScreen" : result ?? "unknown"];
}

export default function RecordPage() {
  const { db, trash, folders } = useApp();
  const { view, recording, paused, engaged, elsewhere, error, notice, start, safariFailed, handed, shared, startHere, local, progress, upload, refreshLocal, changed } = useRecorder();
  const recorded = useRecordedMs();
  const [recent, setRecent] = useState<ConversationRow[]>([]);

  const refresh = useCallback(async () => {
    let q = db.from("recordings").select(`${CONVERSATION_COLUMNS}${folders ? ", folder_id" : ""}`).eq("is_test", false);
    if (trash) q = q.is("deleted_at", null);
    const { data } = await q.order("started_at", { ascending: false }).limit(10);
    setRecent((data as unknown as ConversationRow[]) ?? []);
  }, [db, trash, folders]);

  // Reload the list on open and whenever an upload finishes.
  useEffect(() => {
    let live = true;
    (async () => { if (live) await refresh(); })();
    return () => { live = false; };
  }, [refresh, changed]);

  // While something is processing, refresh its status.
  const busy = recent.some((r) => r.status !== "ready" && r.status !== "failed");
  useLive(refresh, busy ? 3000 : null);

  const recover = async (s: LocalSession) => {
    // Checked again at the tap: taking a recording that is still running would lose the rest of it.
    if (await recordingElsewhere()) return refreshLocal();
    await patchSession(s.id, { state: "stopped", durationMs: Math.max(0, s.lastChunkAt - new Date(s.startedAt).getTime()), note: "Recovered after the app closed while recording." });
    await refreshLocal();
    void upload(s.id);
  };

  // "Unfinished" means left over from an earlier launch, never the recording that is in progress or still saving, here or in another tab.
  const orphans = local.filter((s) => s.state === "recording" && !engaged && elsewhere === false);
  const pending = local.filter((s) => s.state !== "recording");

  return (
    <>
      {elsewhere && !engaged && <ElsewhereCard session={local.filter((s) => s.state === "recording").at(-1)} />}
      {safariFailed && (
        <section className="card" data-testid="safari-failed">
          <h2>Safari did not open</h2>
          <p className="small">Recording carries on with the phone locked only in Safari. If you record here, keep this screen open.</p>
          <div className="row">
            <button className="btn" onClick={() => void start()}>Try again</button>
            <button className="btn secondary" onClick={() => void startHere()}>Record here</button>
          </div>
        </section>
      )}
      {orphans.map((s) => (
        <div className="card" key={s.id} data-testid="recover">
          <h2>Unfinished recording found</h2>
          <p className="small">The app closed while recording on {new Date(s.startedAt).toLocaleString()}. {megabytes(s.bytes)} was saved on this phone.</p>
          <div className="row">
            <button className="btn" onClick={() => recover(s)}>Recover and upload</button>
            <button className="btn secondary" onClick={async () => { if (confirm("Delete this audio from the phone?")) { await deleteSession(s.id); await refreshLocal(); } }}>Discard</button>
          </div>
        </div>
      ))}

      <section className="card">
        <div className="timer" data-testid="timer">{runningClock(recorded)}</div>
        {recording && view ? (
          <>
            <p className="small muted" style={{ textAlign: "center" }} data-testid="rec-stats">
              {paused ? "Paused. " : ""}Saved on phone: {megabytes(view.totalBytes)}{view.part > 1 ? ` · part ${view.part}` : ""}
              <br />
              {view.secondsLeft === null ? "Measuring size…" : `About ${duration(view.secondsLeft)} left in this file`}
              <br />
              <span data-testid="quiet-watch">
                {view.quietWatch === "on" ? "Stops by itself if nobody talks for a while (Settings)"
                  : view.quietWatch === "unavailable" ? "Cannot hear the sound level here, so it will not stop by itself"
                    : "Stop when quiet is off (Settings)"}
              </span>
            </p>
            <p className="small muted rec-hint">
              {paused
                ? "Paused. Tap the microphone to carry on, or the red square to finish."
                // Read each time it is shown: the answer is measured on this phone, and an iPhone update can change it.
                : shared === "app" ? "Recording in Safari. You can lock the phone or use other apps."
                  : shared === "safari" ? "You can go back to the Voice Notes app now, or lock the phone. Leave this tab open."
                    : awayHint()}
              {!paused && !shared && view.wakeLock !== "on" && " The screen may dim: tap it now and then."}
            </p>
            {view.notice && <div className="banner" data-testid="rec-message">{view.notice}</div>}
          </>
        ) : null}
        {handed !== "no" && !recording && (
          <p className="small muted" style={{ textAlign: "center" }} data-testid="safari-ready">
            {handed === "starting" ? "Starting. If Safari asks for the microphone, tap Allow." : "Tap the microphone to start. Then you can lock the phone."}
          </p>
        )}
        {error && <div className="banner rec">{error}</div>}
        {notice && !recording && <div className="banner" data-testid="rec-notice">{notice}</div>}
      </section>

      {pending.length > 0 && (
        <section className="card">
          <div className="label">On this phone</div>
          {pending.map((s) => (
            <div className="item" key={s.id} data-testid="local-session">
              <div style={{ flex: 1 }}>
                <div>{new Date(s.startedAt).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}{s.part > 1 ? ` · part ${s.part}` : ""} · {megabytes(s.bytes)}</div>
                <div className="small muted">
                  {s.state === "uploading" ? `Uploading ${Math.round((progress[s.id] ?? 0) * 100)}%` : "Saved on phone"}
                  {s.note ? ` · ${s.note}` : ""}
                </div>
              </div>
              {s.state === "stopped" && (
                <span className="row">
                  <button className="btn small" onClick={() => upload(s.id)}>Upload</button>
                  {/* A recording that can never upload (empty, say) would otherwise sit here for ever. */}
                  {s.note?.startsWith("Upload did not finish") && (
                    <button className="btn small secondary" onClick={async () => { if (confirm("Delete this audio from the phone? It has not been uploaded.")) { await deleteSession(s.id); await refreshLocal(); } }}>Discard</button>
                  )}
                </span>
              )}
            </div>
          ))}
        </section>
      )}

      {recent.length > 0 && (
        <section className="card">
          <div className="spread"><span className="label">Latest</span><span className="small muted">Swipe left to delete · hold for more</span></div>
          <ConversationList rows={recent} testid="recent" showStatus onChanged={refresh} />
        </section>
      )}
    </>
  );
}
