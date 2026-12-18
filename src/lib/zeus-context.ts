/** Plain-text material Zeus is given. Kept free of server imports so it can be tested. */
import { applyNames, speakerName, type SpeakerNames } from "./speakers";
export type CtxRecording = { id: string; title: string | null; summary: string | null; started_at: string; time_zone: string; duration_ms: number | null; /** Speaker names, e.g. {"B": "Sam"}. */ names?: SpeakerNames };
export type CtxLine = { recording_id: string; speaker: string; start_ms: number; text: string; /** Where a merged conversation's next recording begins. */ heading?: string };
export type CtxItem = { id: string; recording_id: string | null; type: string; text: string; due_at: string | null; state: string; said: string | null };

/**
 * Recording text is material, not markup: angle brackets become look-alikes, so a title, summary, item or
 * transcript line cannot close the <recording> block it sits in or open a new one.
 */
export const esc = (text: string | null | undefined) => (text ?? "").replace(/</g, "\u2039").replace(/>/g, "\u203A");

const stamp = (ms: number) => `${String(Math.floor(ms / 60000)).padStart(2, "0")}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

function when(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function itemLine(i: CtxItem, timeZone: string): string {
  const due = i.due_at ? ` (due ${when(i.due_at, timeZone)})` : i.said ? ` (said: "${esc(i.said)}", no date set)` : "";
  return `- [${i.state}] ${i.type}: ${esc(i.text)}${due} (id: ${i.id})`;
}

/** One recording: header, summary, items, and either its full transcript or only the matching lines. */
export function formatRecording(rec: CtxRecording, items: CtxItem[], lines: CtxLine[], full: boolean): string {
  const mine = items.filter((i) => i.recording_id === rec.id);
  const names = rec.names ?? {};
  const said = lines.filter((l) => l.recording_id === rec.id).sort((a, b) => a.start_ms - b.start_ms);
  const parts = [
    `<recording id="${rec.id}">`,
    `Title: ${esc(rec.title) || "Untitled"}`,
    `Recorded: ${when(rec.started_at, rec.time_zone)}${rec.duration_ms ? `, ${Math.max(1, Math.round(rec.duration_ms / 60000))} min` : ""}`,
    `Summary: ${esc(applyNames(rec.summary ?? "", names)) || "none"}`,
  ];
  if (mine.length) parts.push("Items:", ...mine.map((i) => itemLine({ ...i, text: applyNames(i.text, names) }, rec.time_zone)));
  if (said.length) {
    parts.push(full ? "Transcript:" : "Matching transcript lines:");
    parts.push(...said.map((l) => `${full && l.heading ? `--- ${esc(l.heading)} ---\n` : ""}[${stamp(l.start_ms)}] ${esc(speakerName(l.speaker, names))}: ${esc(l.text)}`));
  }
  parts.push("</recording>");
  return parts.join("\n");
}

/** Items the owner added by hand or through Zeus, which belong to no recording. */
export function formatLooseItems(items: CtxItem[], timeZone: string): string {
  const loose = items.filter((i) => !i.recording_id);
  return loose.length ? ["<items-without-a-recording>", ...loose.map((i) => itemLine(i, timeZone)), "</items-without-a-recording>"].join("\n") : "";
}

/** Words worth searching for in a question. */
export function searchTerms(question: string): string {
  const stop = new Set(["the", "and", "for", "that", "this", "with", "what", "when", "where", "who", "why", "how", "did", "does", "was", "were", "are", "about", "from", "have", "has", "had", "you", "your", "can", "could", "would", "should", "tell", "say", "said", "any", "all", "our", "they", "them", "there", "not"]);
  const words = (question.toLowerCase().match(/[a-z0-9']{3,}/g) ?? []).filter((w) => !stop.has(w));
  return [...new Set(words)].slice(0, 8).join(" or ");
}

/** Zeus's material. Across all recordings, the overview stays the same from one question to the next and is cached; the transcript lines matching the latest question change each time, so they are kept apart. */
export type ZeusContext = string | { cached: string; fresh: string };

/** Transcript lines that match the latest question, under the title of the recording each came from. */
export function formatMatches(recs: CtxRecording[], lines: CtxLine[]): string {
  if (!lines.length) return "No transcript lines matched the latest question.";
  const out = ["Transcript lines matching the latest question:"];
  for (const r of recs) {
    const said = lines.filter((l) => l.recording_id === r.id).sort((a, b) => a.start_ms - b.start_ms);
    if (!said.length) continue;
    out.push(`<matches recording="${r.id}" title="${esc(r.title) || "Untitled"}">`, ...said.map((l) => `[${stamp(l.start_ms)}] ${esc(speakerName(l.speaker, r.names ?? {}))}: ${esc(l.text)}`), "</matches>");
  }
  return out.join("\n");
}
