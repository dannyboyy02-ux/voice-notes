/**
 * "Is Speaker B Sam?": what there is to ask about who is speaking. A name is suggested in two ways: the voice
 * sounds like someone the owner has named (heard_names), or the conversation itself says it (said_names).
 * A suggestion is only a name and a place in the conversation. Nobody is named until the owner says yes.
 */
import { cleanName, readNames, type SpeakerNames } from "./speakers";

export type Guess = { name: string; /** Where in the conversation to listen. */ at_ms: number; /** What is said there. */ quote: string };
export type Guesses = Record<string, Guess>;
/** Names a speaker is not, in small letters. */
export type Declined = Record<string, string[]>;

const LABEL = /^[A-Z][A-Z0-9]{0,3}$/;
const entries = (value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? Object.entries(value as Record<string, unknown>).filter(([label]) => LABEL.test(label)) : []);

export function readGuesses(value: unknown): Guesses {
  const out: Guesses = {};
  for (const [label, g] of entries(value) as [string, Partial<Guess> | null][]) {
    const name = typeof g?.name === "string" ? cleanName(g.name) : "";
    if (name && typeof g?.at_ms === "number") out[label] = { name, at_ms: g.at_ms, quote: typeof g.quote === "string" ? g.quote : "" };
  }
  return out;
}

export const readDeclined = (value: unknown): Declined =>
  Object.fromEntries(entries(value).flatMap(([label, list]) => (Array.isArray(list) ? [[label, list.filter((n): n is string => typeof n === "string")]] : [])));

export function decline(value: unknown, speaker: string, name: string): Declined {
  const all = readDeclined(value);
  return { ...all, [speaker]: [...new Set([...(all[speaker] ?? []), name.toLowerCase()])] };
}

export type Question = Guess & { speaker: string };
type Asked = { speaker_names?: unknown; heard_names?: unknown; said_names?: unknown; declined_names?: unknown };

/** The next thing to ask about a conversation, or null. A voice counts for more than words. */
export function questionOf(labels: string[], rec: Asked): Question | null {
  const names = readNames(rec.speaker_names), declined = readDeclined(rec.declined_names);
  for (const guesses of [readGuesses(rec.heard_names), readGuesses(rec.said_names)]) {
    for (const speaker of labels) {
      const guess = guesses[speaker];
      if (guess && !names[speaker] && !declined[speaker]?.includes(guess.name.toLowerCase())) return { ...guess, speaker };
    }
  }
  return null;
}

const QUOTE = 120;
/** Where a name stands in a line, as a whole word. */
const find = (text: string, name: string) => text.search(new RegExp(`(?<![\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu"));

/** At most two lines on a phone, around the place that matters. */
export function shorten(text: string, at = 0): string {
  if (text.length <= QUOTE) return text;
  const from = Math.max(0, Math.min(at - QUOTE / 2, text.length - QUOTE));
  const start = from ? text.indexOf(" ", from) + 1 : 0;
  const end = start + QUOTE >= text.length ? text.length : text.lastIndexOf(" ", start + QUOTE);
  return `${start ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`;
}

/**
 * Names Claude read in the conversation, checked against it. One is kept only if the name really is in the
 * transcript, belongs to a speaker still without a name, and is not claimed for two speakers.
 */
export function fromWords(found: { speaker: string; name: string; at_ms: number | null }[], lines: { speaker: string; start_ms: number; text: string }[], names: SpeakerNames): Guesses {
  const labels = new Set(lines.map((l) => l.speaker));
  const taken = new Set(Object.values(names).map((n) => n.toLowerCase()));
  const out: Guesses = {};
  const by = new Map<string, Set<string>>();
  for (const f of found) {
    const speaker = f.speaker.replace(/^Speaker\s+/i, "").trim().toUpperCase(), name = cleanName(f.name);
    if (!name || !labels.has(speaker) || names[speaker] || taken.has(name.toLowerCase())) continue;
    const saying = lines.filter((l) => find(l.text, name) >= 0);
    const line = saying.find((l) => l.start_ms === f.at_ms) ?? saying[0];
    if (!line) continue;
    by.set(name.toLowerCase(), (by.get(name.toLowerCase()) ?? new Set()).add(speaker));
    out[speaker] ??= { name, at_ms: line.start_ms, quote: shorten(line.text, find(line.text, name)) };
  }
  return Object.fromEntries(Object.entries(out).filter(([, g]) => by.get(g.name.toLowerCase())!.size === 1));
}
