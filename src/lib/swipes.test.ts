import { describe, expect, it } from "vitest";
import { swipeResult, tomorrow, undoValues } from "./swipes";
import type { Item } from "./types";

const now = new Date(2026, 11, 23, 15, 30);
const item = (over: Partial<Item> = {}): Item => ({ id: "1", recording_id: null, type: "todo", text: "x", due_at: null, due_local: null, said: null, quote: null, at_ms: null, state: "active", needs_review: false, notified_at: null, apple_sent_at: null, created_at: now.toISOString(), ...over });

describe("swiping a to-do", () => {
  it("moves to tomorrow at its own time, or nine in the morning", () => {
    expect(tomorrow(null, now)).toEqual(new Date(2026, 11, 24, 9, 0));
    expect(tomorrow(new Date(2026, 11, 20, 14, 15).toISOString(), now)).toEqual(new Date(2026, 11, 24, 14, 15));
    expect(tomorrow(null, new Date(2026, 11, 31, 23, 59))).toEqual(new Date(2027, 0, 1, 9, 0));
  });
  it("makes tomorrow a fresh alarm, and undo gives back what was there", () => {
    const before = item({ type: "todo", state: "suggested", needs_review: true, notified_at: "2026-12-20T00:00:00Z" });
    const { values } = swipeResult("tomorrow", before, now)!;
    expect(values).toMatchObject({ type: "reminder", state: "active", notified_at: null, needs_review: false, due_local: "2026-12-24 09:00" });
    expect({ ...before, ...values, ...undoValues(before, values!) }).toEqual(before);
  });
  it("opens a completed item again, and gives it no date", () => {
    const done = item({ state: "done", done_at: now.toISOString() });
    expect(swipeResult("done", done, now)).toMatchObject({ label: "Not Done", values: { state: "active" } });
    expect(swipeResult("tomorrow", done, now)).toBeNull();
    expect(swipeResult("date", done, now)).toBeNull();
    expect(swipeResult("delete", done, now)).not.toBeNull();
  });
  it("does not delete what was completed before today, whose day an undo would lose", () => {
    expect(swipeResult("delete", item({ state: "done", done_at: new Date(2026, 11, 22).toISOString() }), now)).toBeNull();
    expect(swipeResult("delete", item({ state: "done" }), now)).toBeNull();
  });
  it("does nothing when off", () => expect(swipeResult("off", item(), now)).toBeNull());
});
