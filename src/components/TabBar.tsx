"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { runningClock } from "@/lib/format";
import { askToFinish } from "@/lib/recorder/tabs";
import { BoltIcon, CloseIcon, FolderIcon, MicIcon, NotesIcon, PauseIcon, TodoIcon, WaveIcon } from "./icons";
import { useRecorder } from "./RecorderProvider";
import RecordingScreen, { QuietWarning, useFinish, useRecordedMs } from "./RecordingScreen";

/** Two places on each side of the microphone. */
const TABS = [
  { href: "/notes", label: "Notes", glyph: <NotesIcon /> },
  { href: "/todos", label: "To-Dos", glyph: <TodoIcon /> },
  { href: "/folders", label: "Folders", glyph: <FolderIcon /> },
  { href: "/zeus", label: "Zeus", glyph: <BoltIcon /> },
];

const Slot = createContext<HTMLElement | null>(null);
export const DockSlot = Slot.Provider;
/** Puts a screen's own floating control (the player, the question box) just above the bottom bar. */
export function AboveBar({ children }: { children: React.ReactNode }) {
  const slot = useContext(Slot);
  return slot ? createPortal(children, slot) : null;
}

/** The recording while you look at something else: tap it to fill the screen again. */
function Strip() {
  const { view, paused, pause, resume, setOpen } = useRecorder();
  const recorded = useRecordedMs();
  const finish = useFinish();
  const state = paused ? "Paused" : view?.held ? "Microphone off" : "Recording";
  return (
    <div className="float strip raised" role="group" aria-label="Recording controls" data-testid="strip">
      <button className="strip-open" onClick={() => setOpen(true)} data-testid="strip-open">
        <span className={`rec-dot${state === "Recording" ? "" : " still"}`} aria-hidden="true" />
        <span data-testid="timer">{runningClock(recorded)}</span>
        <span className="muted" data-testid="bar-timer">{state}</span>
      </button>
      <button className="icon-btn" onClick={paused ? resume : pause} aria-label={paused ? "Resume recording" : "Pause recording"} data-testid="record-button">
        {paused ? <MicIcon size={24} /> : <PauseIcon />}
      </button>
      <button className="finish-dot" onClick={finish} aria-label="Finish recording" data-testid="stop-button"><i /></button>
    </div>
  );
}

/** One short message with what can be done about it. */
function Note({ testid, children, onClose }: { testid: string; children: React.ReactNode; onClose?: () => void }) {
  return (
    <div className="float tall raised" role="status" data-testid={testid}>
      {children}
      {onClose && <button className="icon-btn" onClick={onClose} aria-label="Close"><CloseIcon /></button>}
    </div>
  );
}

/** Another tab of the app is recording. */
function Elsewhere() {
  const [asked, setAsked] = useState<"no" | "waiting" | "unanswered">("no");
  useEffect(() => {
    if (asked !== "waiting") return;
    const t = setTimeout(() => setAsked("unanswered"), 10_000);
    return () => clearTimeout(t);
  }, [asked]);
  return (
    <Note testid="elsewhere">
      <span>{asked === "unanswered" ? "The other tab is not answering" : "Recording in another tab"}</span>
      <button className="btn small" disabled={asked === "waiting"} onClick={() => { setAsked("waiting"); askToFinish(); }}>{asked === "waiting" ? "Finishing…" : "Finish"}</button>
    </Note>
  );
}

/** What the recorder has to say, wherever in the app you are. */
function RecorderNotes() {
  const { recording, engaged, elsewhere, error, notice, safariFailed, start, startHere, dismiss } = useRecorder();
  return (
    <>
      {error && <Note testid="rec-error" onClose={dismiss}><span>{error}</span></Note>}
      {notice && !recording && <Note testid="rec-notice" onClose={dismiss}><span>{notice}</span></Note>}
      {safariFailed && (
        <Note testid="safari-failed" onClose={dismiss}>
          <span>Safari did not open</span>
          <button className="btn small secondary" onClick={() => void startHere()}>Record Here</button>
          <button className="btn small" onClick={() => void start()}>Try Again</button>
        </Note>
      )}
      {elsewhere && !engaged && !recording && <Elsewhere />}
    </>
  );
}

/** Tapping the tab you are already on goes back to the top, as in iPhone's own apps. */
const toTop = () => window.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });

/**
 * The foot of every screen. From the bottom up: the bar, with two places on each side of the microphone; the
 * recording, while there is one; the screen's own control; and any short message.
 */
export default function TabBar({ overdue, toast, slotRef }: { overdue: number; toast: React.ReactNode; slotRef: (el: HTMLElement | null) => void }) {
  const pathname = usePathname();
  const { recording, engaged, filling, start, setOpen } = useRecorder();
  const place = (t: (typeof TABS)[number]) => {
    const on = pathname.startsWith(t.href) || (t.href === "/notes" && (pathname === "/" || pathname.startsWith("/merge")));
    return (
      <Link key={t.href} href={t.href} className={on ? "on" : ""} aria-current={on ? "page" : undefined} onClick={() => { if (pathname === t.href) toTop(); }}>
        <span className="glyph">
          {t.glyph}
          {t.href === "/todos" && overdue > 0 && <span className="badge" aria-label={`${overdue} overdue, `} data-testid="overdue-badge">{overdue}</span>}
        </span>
        <span>{t.label}</span>
      </Link>
    );
  };
  return (
    <>
      <div className="dock">
        <div className="dock-stack">
          {toast}
          <RecorderNotes />
          <div className="dock-slot" ref={slotRef} />
          {recording && !filling && <><QuietWarning /><Strip /></>}
        </div>
        <nav className="tabs" aria-label="Main">
          {TABS.slice(0, 2).map(place)}
          {/* One tap starts recording from any screen, and while recording leads back to it: it never ends one.
              A stray tap is harmless: a recording stopped within two seconds is not kept (see RecorderProvider). */}
          {recording || filling
            ? <button className="mic live" onClick={() => setOpen(true)} aria-label="Show the recording" data-testid="show-recording"><WaveIcon size={31} weight={2} /></button>
            : <button className="mic" onClick={() => void start()} disabled={engaged} aria-label={engaged ? "Saving the last recording" : "Start recording"} data-testid="record-button"><MicIcon size={31} /></button>}
          {TABS.slice(2).map(place)}
        </nav>
      </div>
      <RecordingScreen />
    </>
  );
}
