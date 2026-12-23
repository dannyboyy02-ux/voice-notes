"use client";

import { useRef, useState } from "react";

const OPEN = 104;

const HOLD_MS = 500;

export type RowAction = { name: string; tone: "done" | "delete" | "date"; run: () => void | Promise<void> };

/**
 * A list row that slides aside to reveal a button: `left` is what swiping left offers, `right` swiping right.
 * With full, swiping past half the row does it at once. Vertical scrolling is left alone.
 * With onLongPress, holding the row still for half a second (or a right-click) calls it instead of opening the row.
 */
export default function SwipeRow({ children, left, right, full = false, label, onLongPress }: { children: React.ReactNode; left?: RowAction; right?: RowAction; full?: boolean; label: string; onLongPress?: () => void }) {
  const [offset, setOffset] = useState(0);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ x: number; y: number; base: number; width: number; at: number; moved: boolean; locked: boolean } | null>(null);
  // Letting go of a swipe also produces a click on the row. That click must be swallowed, not treated as a tap.
  const justSwiped = useRef(false);
  // A hold has fired: the click that follows letting go must not open the row.
  const held = useRef(false);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelHold = () => { if (holdTimer.current) clearTimeout(holdTimer.current); holdTimer.current = null; };

  const down = (e: React.PointerEvent) => {
    drag.current = { x: e.clientX, y: e.clientY, base: offset, width: e.currentTarget.clientWidth, at: offset, moved: false, locked: false };
    held.current = false;
    cancelHold();
    if (onLongPress && offset === 0 && e.button === 0) {
      holdTimer.current = setTimeout(() => { holdTimer.current = null; drag.current = null; held.current = true; onLongPress(); }, HOLD_MS);
    }
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.locked) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      cancelHold();
      // A mostly vertical move is a scroll, not a swipe.
      if (Math.abs(dy) > Math.abs(dx)) { drag.current = null; return; }
      d.locked = true;
    }
    d.moved = true;
    setDragging(true);
    const most = full ? d.width : OPEN;
    d.at = Math.max(left ? -most : 0, Math.min(right ? most : 0, d.base + dx));
    setOffset(d.at);
  };
  const act = async (action: RowAction) => {
    setBusy(true);
    try { await action.run(); } finally { setBusy(false); setOffset(0); }
  };
  const up = (e: React.PointerEvent) => {
    cancelHold();
    const d = drag.current;
    drag.current = null;
    setDragging(false);
    if (d?.moved) {
      justSwiped.current = true;
      setTimeout(() => { justSwiped.current = false; }, 350);
      const action = d.at < 0 ? left : right;
      // Far enough to mean it. A swipe the phone takes over (cancels) never counts as one.
      if (action && full && e.type === "pointerup" && Math.abs(d.at) > d.width / 2) void act(action);
      setOffset(Math.abs(d.at) > OPEN / 2 && !(full && Math.abs(d.at) > d.width / 2) ? Math.sign(d.at) * OPEN : 0);
    }
  };

  return (
    <div className="swipe" data-testid="swipe-row">
      {([["left", left], ["right", right]] as const).map(([way, action]) => {
        const open = way === "left" ? offset < 0 : offset > 0;
        return action && (
          <button
            key={way}
            className={`swipe-action ${way} ${action.tone}`}
            aria-label={`${action.name} ${label}`}
            tabIndex={open ? 0 : -1}
            disabled={busy}
            // Out of sight until the row moves, or its color shows as a hairline around the rounded corners.
            style={{ width: Math.max(OPEN, Math.abs(offset)), opacity: open ? 1 : 0, pointerEvents: open ? "auto" : "none", transition: open ? "none" : "opacity 0s 0.18s" }}
            onClick={() => void act(action)}
          >
            {busy ? "…" : action.name}
          </button>
        );
      })}
      <div
        className="swipe-front"
        style={{ transform: `translateX(${offset}px)`, transition: dragging ? "none" : "transform 0.18s ease" }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        // A swipe must not also open the row's link; a tap on an open row closes it.
        onContextMenu={(e) => {
          if (!onLongPress) return;
          // The phone's own long-press menu (link preview, copy) gives way to the app's.
          e.preventDefault();
          cancelHold();
          if (!held.current) { held.current = true; onLongPress(); }
        }}
        onClickCapture={(e) => {
          if (held.current) { held.current = false; e.preventDefault(); e.stopPropagation(); return; }
          if (justSwiped.current) { justSwiped.current = false; e.preventDefault(); e.stopPropagation(); return; }
          if (offset !== 0) { e.preventDefault(); e.stopPropagation(); setOffset(0); }
        }}
      >
        {children}
      </div>
    </div>
  );
}
