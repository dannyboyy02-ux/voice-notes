"use client";

import Image from "next/image";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { clock } from "@/lib/format";
import { useRecorder } from "./RecorderProvider";
import { useRecordedMs } from "./TabBar";

/** Long enough that cloth or a palm brushing past does nothing, as with the buttons on iPhone's own lock screen. */
export const HOLD_MS = 900;

const glyph = { width: 26, height: 26, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };

/** A round button that acts only when touched and held; a ring fills around it meanwhile. In the band it has no caption. */
function HoldButton({ label, tone, band, onHold, testid, children }: { label: string; tone?: "stop"; band?: boolean; onHold: () => void; testid: string; children: ReactNode }) {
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
        onPointerUp={release}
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
 * locked (iPhone may cut a web app's microphone off when it is): the screen is black and only a touch and hold on a
 * button does anything. It stays up after the recording ends, so nothing in a pocket can tap the app behind it.
 */
export default function PocketScreen({ onClose }: { onClose: () => void }) {
  const { view, recording, paused, engaged, notice, error, pause, resume, stop, keepGoing } = useRecorder();
  const recorded = useRecordedMs();
  const now = useMinute();
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => { dialog.current?.focus(); }, []);

  const live = recording && !paused && !view?.held;
  const state = recording ? (paused ? "Paused" : view?.held ? "Microphone off" : "Recording") : engaged ? "Saving…" : "Recording ended";
  const quiet = recording && !paused && view?.quietStopIn != null ? view.quietStopIn : null;
  const message = quiet !== null ? `No talking heard. Stopping in ${quiet} s.`
    : recording ? view?.notice ?? (view?.wakeLock !== "on" ? "This phone may lock by itself. Set Auto-Lock to Never for long recordings." : null)
      : engaged ? null : error || notice || "It is saved, and uploads by itself.";
  // iPhone's lock screen shows the hour and minute alone.
  const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).formatToParts(now).filter((p) => p.type !== "dayPeriod").map((p) => p.value).join("").trim();
  // Everything moves a little each minute, so nothing marks the screen.
  const drift = (now.getMinutes() % 4) * 4;

  return createPortal(
    <div ref={dialog} tabIndex={-1} className="pocket" role="dialog" aria-modal="true" aria-label="Pocket screen" data-testid="pocket" onContextMenu={(e) => e.preventDefault()}>
      <div className="pocket-clock" style={{ transform: `translateY(${drift}px)` }}>
        <div className="pocket-date">{now.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</div>
        <div className="pocket-time">{time}</div>
      </div>

      <div className="pocket-foot" style={{ transform: `translateY(${-drift}px)` }}>
        {/* The band, like a Live Activity: what is happening, for how long, and its controls. */}
        <div className="pocket-card" role="group" aria-label="Recording">
          <Image src="/icons/icon-192.png" alt="" width={44} height={44} unoptimized />
          <div className="pocket-what">
            <span role="status" data-testid="pocket-state">{state}</span>
            {recording ? <strong className={live ? "is-live" : ""} data-testid="pocket-timer">{clock(recorded)}</strong> : <strong>Voice Notes</strong>}
          </div>
          {recording && (
            <>
              <HoldButton band label={paused ? "Resume" : "Pause"} onHold={paused ? resume : pause} testid="pocket-pause">
                {paused
                  ? <svg {...glyph} width={22} height={22}><path d="M8 5.5v13l10.5-6.5z" fill="currentColor" /></svg>
                  : <svg {...glyph} width={22} height={22} strokeWidth={3.4}><path d="M8.5 6v12M15.5 6v12" /></svg>}
              </HoldButton>
              <HoldButton band label="Stop" tone="stop" onHold={() => void stop()} testid="pocket-stop"><span className="pocket-square" aria-hidden="true" /></HoldButton>
            </>
          )}
        </div>
        {message && <p className="pocket-message" data-testid="pocket-message">{message}</p>}
        <div className="pocket-actions">
          {quiet !== null && <HoldButton label="Keep going" onHold={keepGoing} testid="pocket-keep"><svg {...glyph}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg></HoldButton>}
          <HoldButton label="Unlock" onHold={onClose} testid="pocket-leave"><svg {...glyph}><rect x="5" y="11" width="14" height="9" rx="2.5" /><path d="M8 11V7.5a4 4 0 0 1 7.6-1.7" /></svg></HoldButton>
        </div>
        <p className="pocket-hint">Touch and hold any button</p>
      </div>
    </div>,
    document.body,
  );
}
