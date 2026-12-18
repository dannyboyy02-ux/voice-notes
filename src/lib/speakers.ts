/**
 * Speaker names. The speech service labels voices A, B, C…; once the owner (or voice recognition) names one,
 * the name is used everywhere that speaker appears: transcript, summary, to-dos, export, Zeus.
 */
export type SpeakerNames = Record<string, string>;

export const MAX_NAME = 40;

/** A name as the owner typed it, tidied; empty means "no name". */
export function cleanName(raw: string): string {
  return raw.replace(/[\u0000-\u001f<>⟦⟧]/g, "").replace(/\s+/g, " ").trim().slice(0, MAX_NAME);
}

/** Reads names saved on a recording, ignoring anything malformed. */
export function readNames(value: unknown): SpeakerNames {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: SpeakerNames = {};
  for (const [label, name] of Object.entries(value as Record<string, unknown>)) {
    if (typeof name === "string" && /^[A-Z][A-Z0-9]{0,3}$/.test(label)) {
      const clean = cleanName(name);
      if (clean) out[label] = clean;
    }
  }
  return out;
}

/** "Sam", or "Speaker B" while unnamed. */
export function speakerName(label: string, names: SpeakerNames): string {
  return names[label] ?? `Speaker ${label}`;
}

/**
 * Puts names into text that was written before the speakers were named: a summary saying "Speaker B agreed
 * to send it" reads "Sam agreed to send it". Only whole "Speaker X" mentions of a named label change.
 */
export function applyNames(text: string, names: SpeakerNames): string {
  if (!Object.keys(names).length) return text;
  return text.replace(/\bSpeaker ([A-Z][A-Z0-9]{0,3})\b/g, (whole, label: string) => names[label] ?? whole);
}
