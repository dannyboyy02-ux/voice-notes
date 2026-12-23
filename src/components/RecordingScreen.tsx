"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { runningClock } from "@/lib/format";
import { DownIcon, MicIcon, PauseIcon } from "./icons";
import { useRecorder } from "./RecorderProvider";

/** A clock that keeps counting between recorder updates, and stands still while paused. */
export function useRecordedMs(): number {
  const { view, recording, paused } = useRecorder();
  const [now, setNow] = useState(0);
  const running = recording && !paused && !view?.held;
  useEffect(() => {
    if (!running) return;
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0); // a clock that has just appeared is right at once
    const t = setInterval(tick, 250);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [running]);
  if (!view || !recording) return 0;
  return view.activeMs + (running ? Math.max(0, now - view.at) : 0);
}

/** Ends the recording and shows the list it is about to appear in. */
export function useFinish(): () => void {
  const { stop } = useRecorder();
  const pathname = usePathname();
  const router = useRouter();
  return () => { void stop(); if (pathname !== "/" && pathname !== "/notes") router.push("/notes"); };
}

/** The last minute before a silent recording ends by itself, with a way to carry on. */
export function QuietWarning({ className = "" }: { className?: string }) {
  const { view, paused, keepGoing } = useRecorder();
  if (view?.quietStopIn == null || paused) return null;
  return (
    <div className={`float tall glass ${className}`} role="alert" data-testid="quiet-warning">
      <span>Stopping in {Math.floor(view.quietStopIn / 60)}:{String(view.quietStopIn % 60).padStart(2, "0")}</span>
      <button className="btn small" onClick={keepGoing} data-testid="keep-recording">Keep Recording</button>
    </div>
  );
}

const BARS = 47;
/** The last bars drawn, and for which recording, so they are still there when the screen is opened again. */
let drawn: { of: number; bars: number[] } = { of: 0, bars: [] };
/** The sound itself, as it is heard: nothing moves unless the microphone is really picking something up. */
function Levels({ still, of }: { still: boolean; of: number }) {
  const { level } = useRecorder();
  const [bars, setBars] = useState<number[]>(() => (drawn.of === of ? drawn.bars : []));
  useEffect(() => {
    const t = setInterval(() => {
      const now = level();
      if (now === null) return;
      drawn = { of, bars: [...(drawn.of === of ? drawn.bars : []).slice(1 - BARS), now] };
      setBars(drawn.bars);
    }, 90);
    return () => clearInterval(t);
  }, [level, of]);
  // A recording made in Safari sends no sound level here, so none is drawn.
  if (!bars.length) return <div className="levels" />;
  return (
    <div className={`levels${still ? " still" : ""}`} aria-hidden="true" data-testid="levels">
      {Array.from({ length: BARS }, (_, i) => {
        const v = bars[i - (BARS - bars.length)];
        return <i key={i} className={v === undefined ? "idle" : ""} style={{ height: 4 + Math.round((v ?? 0) * 116) }} />;
      })}
    </div>
  );
}

/**
 * Recording, filling the screen: the time, the sound, and two buttons. The arrow at the top puts it away
 * while it carries on, as a strip above the bottom bar.
 */
export default function RecordingScreen() {
  const { view, recording, paused, engaged, handed, filling: shown, setOpen, start, pause, resume } = useRecorder();
  const recorded = useRecordedMs();
  const finish = useFinish();
  // Opened from the Home Screen app, and Safari wants a tap before it lets the microphone on.
  const waiting = !recording && !engaged && handed === "tap";
  useEffect(() => {
    if (!shown) return;
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = before; };
  }, [shown]);
  if (!shown) return null;
  const still = paused || !!view?.held || !recording;
  return (
    <div className="recording-screen" role="dialog" aria-modal="true" aria-label="Recording" data-testid="recording-screen" data-bytes={view?.totalBytes ?? 0} data-quiet={view?.quietWatch}>
      <div className="recording-top">
        <button className="icon-btn glass" onClick={() => setOpen(false)} aria-label="Back to the app" data-testid="recording-close"><DownIcon /></button>
        <div className="recording-state" data-testid="bar-timer">
          {recording && !still && <span className="rec-dot" aria-hidden="true" />}
          {recording ? (paused ? "Paused" : view?.held ? "Microphone off" : "Recording") : ""}
        </div>
      </div>
      <div className="recording-middle">
        <div className={`recording-clock${still ? " still" : ""}`} role="timer" data-testid="timer">{runningClock(recorded)}</div>
        <Levels key={view?.startedAt ?? 0} of={view?.startedAt ?? 0} still={still} />
      </div>
      {recording && (view?.notice || view?.quietStopIn != null) && (
        <div className="recording-notes">
          {view.notice && <div className="banner" data-testid="rec-message">{view.notice}</div>}
          <QuietWarning />
        </div>
      )}
      <div className="recording-buttons">
        {waiting ? (
          <div className="big"><button className="blue" onClick={() => void start()} aria-label="Record" data-testid="record-button"><MicIcon size={34} /></button><span>Record</span></div>
        ) : (
          <>
            <div className="big">
              {paused
                ? <button className="blue" onClick={resume} aria-label="Resume recording" data-testid="record-button"><MicIcon size={34} /></button>
                : <button className="glass" onClick={pause} disabled={!recording} aria-label="Pause recording" data-testid="record-button"><PauseIcon size={30} /></button>}
              <span aria-hidden="true">{paused ? "Resume" : "Pause"}</span>
            </div>
            <div className="big">
              <button className="finish" onClick={finish} disabled={!recording} aria-label="Finish recording" data-testid="stop-button"><i /></button>
              <span aria-hidden="true">Finish</span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
