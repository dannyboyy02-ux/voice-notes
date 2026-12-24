/**
 * Voice recognition: once a speaker is named, their voice is remembered (a "voiceprint", made by pyannoteAI
 * from a short sample of them alone), and later recordings are matched against the voices remembered.
 * These are the pure parts, kept apart so they can be tested.
 */

export type TimedLine = { speaker: string; start_ms: number; end_ms: number };
export type Clip = { start_ms: number; end_ms: number };

/** How much of one person's voice to send for a voiceprint, and the shortest stretch worth using. */
export const SAMPLE_MS = 20_000;
const MIN_CLIP_MS = 1_500;
const MAX_CLIP_MS = 8_000;
/** Kept clear of the edges of a line, where another voice may still be finishing. */
const EDGE_MS = 250;

/**
 * Picks stretches where only this speaker is talking: their longest lines first, trimmed at the edges and
 * kept short, until about 20 seconds are gathered. Lines that overlap anyone else's are skipped.
 */
export function pickClips(lines: TimedLine[], label: string, total = SAMPLE_MS): Clip[] {
  const others = lines.filter((l) => l.speaker !== label);
  const overlapsOther = (l: TimedLine) => others.some((o) => o.start_ms < l.end_ms && o.end_ms > l.start_ms);
  const candidates = lines
    .filter((l) => l.speaker === label && !overlapsOther(l))
    .map((l) => ({ start_ms: l.start_ms + EDGE_MS, end_ms: l.end_ms - EDGE_MS }))
    .filter((c) => c.end_ms - c.start_ms >= MIN_CLIP_MS)
    .sort((a, b) => (b.end_ms - b.start_ms) - (a.end_ms - a.start_ms));
  const out: Clip[] = [];
  let have = 0;
  for (const c of candidates) {
    if (have >= total) break;
    const len = Math.min(c.end_ms - c.start_ms, MAX_CLIP_MS, total - have);
    if (len < MIN_CLIP_MS) break;
    out.push({ start_ms: c.start_ms, end_ms: c.start_ms + len });
    have += len;
  }
  return out.sort((a, b) => a.start_ms - b.start_ms);
}

/** The shortest sample worth enrolling: less than this and a voiceprint would be unreliable. */
export const MIN_SAMPLE_MS = 6_000;
export const sampleLength = (clips: Clip[]) => clips.reduce((n, c) => n + c.end_ms - c.start_ms, 0);

/** One segment of pyannoteAI's answer: a stretch of audio (seconds) and the remembered voice it matched, if any. */
export type Identified = { start: number; end: number; match: string | null };

/**
 * Which remembered voice each of the transcript's speakers is. A speaker takes the voice heard over most of
 * their speaking time, and only if it covers at least half of it; each voice goes to one speaker at most.
 */
export function assignVoices(lines: TimedLine[], segments: Identified[], minShare = 0.5): Record<string, string> {
  const talk = new Map<string, number>();
  const overlap = new Map<string, Map<string, number>>();
  for (const l of lines) {
    talk.set(l.speaker, (talk.get(l.speaker) ?? 0) + (l.end_ms - l.start_ms));
    for (const s of segments) {
      if (!s.match) continue;
      const ms = Math.min(l.end_ms, s.end * 1000) - Math.max(l.start_ms, s.start * 1000);
      if (ms <= 0) continue;
      const byVoice = overlap.get(l.speaker) ?? new Map<string, number>();
      byVoice.set(s.match, (byVoice.get(s.match) ?? 0) + ms);
      overlap.set(l.speaker, byVoice);
    }
  }
  const pairs: { speaker: string; voice: string; ms: number }[] = [];
  for (const [speaker, byVoice] of overlap) for (const [voice, ms] of byVoice) pairs.push({ speaker, voice, ms });
  pairs.sort((a, b) => b.ms - a.ms);
  const out: Record<string, string> = {};
  const taken = new Set<string>();
  for (const p of pairs) {
    if (out[p.speaker] || taken.has(p.voice)) continue;
    if (p.ms < minShare * (talk.get(p.speaker) ?? Infinity)) continue;
    out[p.speaker] = p.voice;
    taken.add(p.voice);
  }
  return out;
}
