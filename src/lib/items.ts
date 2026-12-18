import { resolveDue } from "./dates";
import type { ExtractionResult } from "./extract-schema";

export type ItemRow = {
  recording_id: string;
  user_id: string;
  type: "todo" | "reminder";
  text: string;
  due_at: string | null;
  due_local: string | null;
  said: string | null;
  quote: string | null;
  at_ms: number | null;
  state: "suggested" | "active";
  needs_review: boolean;
  is_test: boolean;
};

/**
 * Turns Claude's items into rows. Clear items become active straight away.
 * Unclear ones, and reminders whose date cannot be pinned down, wait in Review with no alarm.
 */
export function buildItemRows(
  extraction: ExtractionResult,
  rec: { id: string; user_id: string; started_at: string; time_zone: string; is_test?: boolean },
): ItemRow[] {
  return extraction.items
    .filter((i) => i.text.trim())
    .map((i) => {
      let dueAt: string | null = null;
      let review = i.needs_review;
      if (i.type === "reminder") {
        const r = resolveDue(i.due_local, rec.time_zone, rec.started_at);
        dueAt = r.needsReview ? null : r.dueAt;
        review = review || r.needsReview;
      }
      return {
        recording_id: rec.id,
        user_id: rec.user_id,
        type: i.type,
        text: i.text.trim(),
        // An item sent to Review never keeps an alarm.
        due_at: review ? null : dueAt,
        due_local: i.due_local,
        said: i.said,
        quote: i.quote,
        at_ms: i.at_ms === null ? null : Math.max(0, Math.round(i.at_ms)),
        state: review ? "suggested" : "active",
        needs_review: review,
        is_test: rec.is_test ?? false,
      };
    });
}

const FILLER = new Set(["the", "a", "an", "to", "of", "for", "and", "about", "on", "in", "with", "my", "your", "his", "her", "their", "our", "that", "this"]);
const words = (text: string) => new Set((text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => !FILLER.has(w)));

/** Whether two item texts describe the same task, allowing for small rewording between model runs. */
export function sameTask(a: string, b: string): boolean {
  const x = words(a);
  const y = words(b);
  if (!x.size || !y.size) return a.trim().toLowerCase() === b.trim().toLowerCase();
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  // Same if most of the shorter one appears in the longer one, and they overlap well overall.
  return shared / Math.min(x.size, y.size) >= 0.8 && shared / (x.size + y.size - shared) >= 0.5;
}

/** Two texts with exactly the same words once filler is set aside ("Book the inspector", "Book inspector"). */
function sameWords(a: string, b: string): boolean {
  const x = words(a);
  const y = words(b);
  if (x.size !== y.size) return false;
  for (const w of x) if (!y.has(w)) return false;
  return x.size > 0 || a.trim().toLowerCase() === b.trim().toLowerCase();
}

export type ItemLike = { text: string; type?: string | null; due_at?: string | null; said?: string | null };
const dueKey = (d: string | null | undefined) => (d ? Date.parse(d) : null);
const saidKey = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

/**
 * Whether two items are the same task. The wording must match (closely, or exactly with `exact`), and so must
 * the time: "Take medicine" at 8 am and "Take medicine" at 8 pm are two reminders. An item whose time the owner
 * changed still counts as the one that was said, because the spoken words it came from are the same.
 */
export function sameItem(a: ItemLike, b: ItemLike, exact = false): boolean {
  if (a.type && b.type && a.type !== b.type) return false;
  const sameTime = dueKey(a.due_at) === dueKey(b.due_at) || (saidKey(a.said) !== "" && saidKey(a.said) === saidKey(b.said));
  if (!sameTime) return false;
  return exact ? sameWords(a.text, b.text) : sameTask(a.text, b.text);
}

/**
 * On a repeat or a redo, the items already on a recording are kept: the owner may have edited,
 * dated, completed or dismissed them. Only genuinely new tasks from the fresh run are added.
 * Within one run, only items with exactly the same words and time are treated as one: two tasks that differ
 * by a name ("send the contract to Acme legal" and "… to Beta legal") are both kept.
 */
export function onlyNewItems<T extends ItemLike>(fresh: T[], existing: (ItemLike | string)[]): T[] {
  const have = existing.map((e) => (typeof e === "string" ? { text: e } : e));
  const kept: T[] = [];
  for (const row of fresh) {
    if (have.some((h) => sameItem(h, row))) continue;
    if (kept.some((k) => sameItem(k, row, true))) continue;
    kept.push(row);
  }
  return kept;
}
