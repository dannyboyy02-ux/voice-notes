import { doneToday } from "./done";
import { localIso } from "./format";
import type { Item } from "./types";

/**
 * What swiping a to-do does, one action for each direction, chosen in Settings.
 * The choice is kept on this phone, like the look, so it needs no database change.
 */
export type SwipeAction = "done" | "tomorrow" | "date" | "delete" | "off";
export type SwipeSide = "right" | "left";
export const SWIPE_CHOICES: [SwipeAction, string][] = [["done", "Done"], ["tomorrow", "Tomorrow"], ["date", "Set Date"], ["delete", "Delete"], ["off", "Off"]];
export const SWIPE_DEFAULTS: Record<SwipeSide, SwipeAction> = { right: "done", left: "delete" };

const key = (side: SwipeSide) => `voice-notes-swipe-${side}`;
export function readSwipe(side: SwipeSide): SwipeAction {
  try {
    const saved = localStorage.getItem(key(side));
    return SWIPE_CHOICES.find(([id]) => id === saved)?.[0] ?? SWIPE_DEFAULTS[side];
  } catch {
    return SWIPE_DEFAULTS[side];
  }
}
export function saveSwipe(side: SwipeSide, action: SwipeAction): void {
  try { localStorage.setItem(key(side), action); } catch { /* applies to this visit only */ }
}

export type SwipeResult = {
  label: string;
  tone: "done" | "delete" | "date";
  /** What to write. Absent when the swipe opens the editor instead. */
  values?: Partial<Item>;
  /** Said afterwards with Undo beside it. Absent where the row itself shows how to go back. */
  said?: string;
};

/** Tomorrow at the time it already had, or at nine in the morning when it had none. */
export function tomorrow(due: string | null, now = new Date()): Date {
  const had = due ? new Date(due) : null;
  const d = new Date(now);
  d.setDate(d.getDate() + 1);
  d.setHours(had ? had.getHours() : 9, had ? had.getMinutes() : 0, 0, 0);
  return d;
}

/** What an action means for this item, or null when it does not apply, and then the row does not move that way. */
export function swipeResult(action: SwipeAction, item: Item, now = new Date()): SwipeResult | null {
  const done = item.state === "done";
  switch (action) {
    case "done":
      return done
        ? { label: "Not Done", tone: "done", values: { state: "active" } }
        : { label: "Done", tone: "done", values: { state: "done", needs_review: false }, said: "Done" };
    case "tomorrow": {
      if (done) return null;
      const due = tomorrow(item.due_at, now).toISOString();
      // A new time is a new alarm, as when it is set in the editor.
      return { label: "Tomorrow", tone: "date", said: "Moved to tomorrow", values: { type: "reminder", state: "active", due_at: due, due_local: localIso(due).replace("T", " "), notified_at: null, needs_review: false } };
    }
    case "date":
      return done ? null : { label: "Set Date", tone: "date" };
    case "delete":
      // Undo on something completed before today would mark it completed today, so those stay put.
      return done && !(item.done_at && doneToday(item, now)) ? null : { label: "Delete", tone: "delete", values: { state: "dismissed" }, said: "Deleted" };
    default:
      return null;
  }
}

/** The values that put an item back as it was before a change. */
export function undoValues(item: Item, values: Partial<Item>): Partial<Item> {
  return Object.fromEntries((Object.keys(values) as (keyof Item)[]).map((k) => [k, item[k]])) as Partial<Item>;
}
