"use client";

import Image from "next/image";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { runningClock } from "@/lib/format";
import { useRecorder } from "./RecorderProvider";
import { useRecordedMs } from "./TabBar";

/** Long enough that cloth or a palm brushing past does nothing, as with the buttons on iPhone's own lock screen. */
export const HOLD_MS = 900;
/** Untouched for this long, the screen dims, as iPhone's Always-On display does, to spare the battery. */
const DIM_AFTER_MS = 12_000;

// Solid shapes with soft corners, like the symbols on iPhone's lock screen.
const glyph = { viewBox: "0 0 24 24", fill: "currentColor", stroke: "currentColor", strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
const PauseGlyph = <svg {...glyph} width={24} height={24} strokeWidth={0}><rect x="5.5" y="4.5" width="4.6" height="15" rx="1.5" /><rect x="13.9" y="4.5" width="4.6" height="15" rx="1.5" /></svg>;
const PlayGlyph = <svg {...glyph} width={24} height={24} strokeWidth={2}><path d="M8 5.6v12.8L18.4 12z" /></svg>;
const StopGlyph = <svg {...glyph} width={24} height={24} strokeWidth={0}><rect x="4.5" y="4.5" width="15" height="15" rx="3.2" /></svg>;
const CheckGlyph = <svg {...glyph} width={26} height={26} fill="none" strokeWidth={2.6}><path d="M5 12.8l4.4 4.4L19 7.4" /></svg>;
const Lock = ({ open, size }: { open?: boolean; size: number }) => (
  <svg {...glyph} width={size} height={size} strokeWidth={0}>
    <rect x="4.5" y="10.5" width="15" height="11" rx="2.8" />
    <path d={open ? "M7.8 11V7a4.2 4.2 0 0 1 8.1-1.6" : "M7.8 11V7a4.2 4.2 0 0 1 8.4 0v4"} fill="none" strokeWidth={2.2} />
  </svg>
);

/** A round button that acts only when touched and held; a ring fills around it meanwhile. In the band it has no caption. */
function HoldButton({ label, tone, band, onHold, onTap, testid, children }: { label: string; tone?: "stop"; band?: boolean; onHold: () => void; onTap: () => void; testid: string; children: ReactNode }) {
  const [holding, setHolding] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const release = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; setHolding(false); };
  const press = () => { release(); setHolding(true); timer.current = setTimeout(() => { release(); onHold(); }, HOLD_MS); };
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return (
    <div className={band ? "pocket-band-action" : "pocket-action"}>
      <button
        className={`pocket-button ${tone ?? ""} ${holding ? "is-held" : ""}`}
        aria-label={label}
        onPointerDown={press}
        onPointerUp={() => { if (timer.current) onTap(); release(); }}
        onPointerLeave={release}
        onPointerCancel={release}
        // A keyboard or VoiceOver press has no touch behind it (detail is 0), so it cannot come from a pocket.
        onClick={(e) => { if (e.detail === 0) onHold(); }}
        data-testid={testid}
      >
        <svg className="pocket-ring" viewBox="0 0 72 72" aria-hidden="true"><circle cx="36" cy="36" r="34" pathLength="1" /></svg>
        {children}
      </button>
      {!band && <span aria-hidden="true">{label}</span>}
    </div>
  );
}

/** The time of day, right on the minute. */
function useMinute(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setTimeout(() => setNow(new Date()), 60_000 - (now.getTime() % 60_000) + 50);
    return () => clearTimeout(t);
  }, [now]);
  return now;
}

/**
 * The app's own lock screen, for a phone in a pocket or face up on a table while it records. The phone itself is not
 * locked (iPhone may cut a web app's microphone off when it is), but only a touch and hold on a button does anything. It stays up after the recording ends, so nothing in a pocket can tap the app behind it.
 */
export default function PocketScreen({ onClose }: { onClose: () => void }) {
  const { view, recording, paused, engaged, notice, error, pause, resume, stop, keepGoing } = useRecorder();
  const recorded = useRecordedMs();
  const now = useMinute();
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => { dialog.current?.focus(); }, []);
  // A quick tap does nothing but say how: touch and hold.
  const [hint, setHint] = useState(false);
  useEffect(() => {
    if (!hint) return;
    const t = setTimeout(() => setHint(false), 2500);
    return () => clearTimeout(t);
  }, [hint]);
  const onTap = () => setHint(true);

  const [awake, setAwake] = useState(0);
  const [dim, setDim] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setDim(true), DIM_AFTER_MS);
    return () => clearTimeout(t);
  }, [awake]);
  const wake = () => { setDim(false); setAwake((n) => n + 1); };

  const live = recording && !paused && !view?.held;
  const state = recording ? (paused ? "Paused" : view?.held ? "Microphone off" : "Recording") : engaged ? "Saving…" : "Recording ended";
  const quiet = recording && !paused && view?.quietStopIn != null ? view.quietStopIn : null;
  const message = hint ? "Touch and hold to use a button."
    : quiet !== null ? `No talking heard. Stopping in ${quiet} s.`
    : recording ? view?.notice ?? (view?.wakeLock !== "on" ? "This phone may lock by itself. Set Auto-Lock to Never for long recordings." : "Touch and hold to use a button.")
      : engaged ? null : error || notice || "It is saved, and uploads by itself.";
  // iPhone's lock screen shows the hour and minute alone.
  const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).formatToParts(now).filter((p) => p.type !== "dayPeriod").map((p) => p.value).join("").trim();
  // Everything moves a little each minute, so nothing marks the screen.
  const drift = (now.getMinutes() % 4) * 4;

  return createPortal(
    <div ref={dialog} tabIndex={-1} className={`pocket ${dim && quiet === null ? "is-dim" : ""}`} onPointerDown={wake} role="dialog" aria-modal="true" aria-label="Pocket screen" data-testid="pocket" onContextMenu={(e) => e.preventDefault()}>
      <div className="pocket-clock" style={{ transform: `translateY(${drift}px)` }}>
        <div className="pocket-lock"><Lock size={24} /></div>
        <div className="pocket-date">{now.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</div>
        <div className="pocket-time">{time}</div>
      </div>

      <div className="pocket-foot" style={{ transform: `translateY(${-drift}px)` }}>
        {/* The band, like a Live Activity: what is happening, for how long, and its controls. */}
        <div className="pocket-card" role="group" aria-label="Recording">
          <Image src="/icons/icon-192.png" alt="" width={44} height={44} unoptimized />
          <div className="pocket-what">
            <span role="status" data-testid="pocket-state">{state}</span>
            {recording ? <strong className={live ? "is-live" : ""} data-testid="pocket-timer">{runningClock(recorded)}</strong> : <strong>Voice Notes</strong>}
          </div>
          {recording && (
            <>
              <HoldButton band onTap={onTap} label={paused ? "Resume" : "Pause"} onHold={paused ? resume : pause} testid="pocket-pause">
                {paused ? PlayGlyph : PauseGlyph}
              </HoldButton>
              <HoldButton band onTap={onTap} label="Stop" tone="stop" onHold={() => void stop()} testid="pocket-stop">{StopGlyph}</HoldButton>
            </>
          )}
        </div>
        {message && <p className="pocket-message" data-testid="pocket-message">{message}</p>}
        <div className="pocket-actions">
          {quiet !== null && <HoldButton onTap={onTap} label="Keep Recording" onHold={keepGoing} testid="pocket-keep">{CheckGlyph}</HoldButton>}
          <HoldButton onTap={onTap} label="Unlock" onHold={onClose} testid="pocket-leave"><Lock open size={26} /></HoldButton>
        </div>
      </div>
    </div>,
    document.body,
  );
}
