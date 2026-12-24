/**
 * Recognizing voices: the parts that only calculate, kept apart so they can be tested. The server listens to a
 * few clips of each speaker (src/lib/server/voice-print.ts); here it is decided which clips to use and who a
 * speaker sounds like. Being unsure means staying quiet: a missing question is better than a wrong one.
 */

export type TimedLine = { speaker: string; start_ms: number; end_ms: number };
export type Clip = { start_ms: number; end_ms: number };

/** How much of one person's voice to listen to, and the shortest stretch worth using. */
export const SAMPLE_MS = 30_000;
const MIN_CLIP_MS = 1_500;
const MAX_CLIP_MS = 6_000;
/** Kept clear of the edges of a line, where another voice may still be finishing. */
const EDGE_MS = 250;

/**
 * Picks stretches where only this speaker is talking, longest lines first, trimmed at the edges and kept short,
 * until enough is gathered. Lines that overlap anyone else's are skipped. A long line gives a second clip only
 * once every line has given its first, so what is listened to comes from as many moments as possible.
 */
export function pickClips(lines: TimedLine[], label: string, total = SAMPLE_MS): Clip[] {
  const others = lines.filter((l) => l.speaker !== label);
  const overlapsOther = (l: TimedLine) => others.some((o) => o.start_ms < l.end_ms && o.end_ms > l.start_ms);
  const candidates: (Clip & { turn: number })[] = [];
  for (const l of lines) {
    if (l.speaker !== label || overlapsOther(l)) continue;
    const end = l.end_ms - EDGE_MS;
    for (let turn = 0, at = l.start_ms + EDGE_MS; end - at >= MIN_CLIP_MS && turn * MAX_CLIP_MS < total; turn++, at += MAX_CLIP_MS) {
      candidates.push({ start_ms: at, end_ms: Math.min(end, at + MAX_CLIP_MS), turn });
    }
  }
  const length = (c: Clip) => c.end_ms - c.start_ms;
  candidates.sort((a, b) => a.turn - b.turn || length(b) - length(a));
  const out: Clip[] = [];
  let have = 0;
  for (const c of candidates) {
    const len = Math.min(length(c), total - have);
    if (len < MIN_CLIP_MS) break;
    out.push({ start_ms: c.start_ms, end_ms: c.start_ms + len });
    have += len;
  }
  return out.sort((a, b) => a.start_ms - b.start_ms);
}

/** A voice as a direction of length 1 (server/voice-print.ts): the closer two point, the likelier one person. */
export type Print = Float32Array;
export const likeness = (a: Print, b: Print) => { let n = 0; for (let i = 0; i < a.length; i++) n += a[i] * b[i]; return n; };
/** Several prints of one person as one, the longer ones counting for more. */
export function blend(parts: { print: Print; ms: number }[]): Print {
  const out = new Float32Array(parts[0].print.length);
  for (const { print, ms } of parts) for (let i = 0; i < out.length; i++) out[i] += print[i] * ms;
  const length = Math.hypot(...out) || 1;
  return out.map((n) => n / length);
}

/** Two clips this alike are taken for one person. */
const SAME_CLIP = 0.5;
/** A speaker this like a named person is asked about. */
const SAME_VOICE = 0.6;

export type Listened = { print: Print; ms: number; /** Clear enough to learn a named person's voice from. */ sure: boolean; /** The clip most like the rest. */ best: number };

/**
 * What a speaker sounds like, from their clips. The speech service sometimes puts someone else's words under a
 * speaker, so only the largest set of clips that agree with one another counts, and it has to be at least half.
 */
export function listen(clips: { print: Print; ms: number }[]): Listened | null {
  const total = clips.reduce((n, c) => n + c.ms, 0);
  let best = -1, ms = 0;
  clips.forEach((c, i) => {
    const agree = clips.reduce((n, o) => n + (likeness(c.print, o.print) > SAME_CLIP ? o.ms : 0), 0);
    if (agree > ms) { best = i; ms = agree; }
  });
  if (best < 0 || ms < total * 0.5 || ms < 6_000) return null;
  const kept = clips.filter((c) => likeness(clips[best].print, c.print) > SAME_CLIP);
  return { print: blend(kept), ms, sure: ms >= total * 0.6 && ms >= 10_000, best };
}

/** The person a voice is most like, if it is alike enough to ask. */
export function soundsLike(print: Print, people: { name: string; print: Print }[], not: string[] = []): string | null {
  let who: string | null = null, most = SAME_VOICE;
  for (const p of people) {
    const like = not.includes(p.name.toLowerCase()) ? 0 : likeness(print, p.print);
    if (like >= most) { who = p.name; most = like; }
  }
  return who;
}
