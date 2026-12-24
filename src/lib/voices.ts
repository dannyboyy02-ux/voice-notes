/**
 * Recognizing voices: the parts that only calculate, kept apart so they can be tested. The server listens to a
 * few clips of each speaker (src/lib/server/voice-print.ts); here it is decided which clips and which speakers
 * are the same person. Being unsure means staying quiet: a missing question is better than a wrong one.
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
/** Two speakers this alike are asked about as one person. */
export const SAME_VOICE = 0.6;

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

export type KnownVoice = { id: string; name: string | null; print: Print; ms: number; sure: boolean; /** Names it is not, in small letters; "*" is never to be asked about. */ declined: string[] };

/** Everyone named, each with one print made from all the conversations they were named in. */
export function peopleOf(voices: KnownVoice[]): { name: string; print: Print | null }[] {
  const byName = new Map<string, KnownVoice[]>();
  for (const v of voices) if (v.name) byName.set(v.name.toLowerCase(), [...(byName.get(v.name.toLowerCase()) ?? []), v]);
  return [...byName.values()].map((list) => {
    const sure = list.filter((v) => v.sure);
    return { name: list[0].name!, print: sure.length ? blend(sure) : null };
  });
}

/** What to ask the owner: the voices nobody has named, each with who it sounds like, or together with the others it sounds like. */
export function asksOf(voices: KnownVoice[]): { name: string | null; ids: string[] }[] {
  const people = peopleOf(voices);
  const byPerson = new Map<string, string[]>();
  const rest: KnownVoice[] = [];
  for (const v of voices) {
    if (v.name || v.declined.includes("*")) continue;
    let who: string | null = null, most = SAME_VOICE;
    for (const p of people) {
      const like = p.print && !v.declined.includes(p.name.toLowerCase()) ? likeness(v.print, p.print) : 0;
      if (like >= most) { who = p.name; most = like; }
    }
    if (who) byPerson.set(who, [...(byPerson.get(who) ?? []), v.id]);
    else rest.push(v);
  }
  return [...[...byPerson].map(([name, ids]) => ({ name, ids })), ...together(rest).map((ids) => ({ name: null, ids }))];
}

/** Puts voices together while the average likeness between two sets stays high enough: one odd pair neither joins nor parts them. */
export function together(voices: { id: string; print: Print }[], enough = SAME_VOICE): string[][] {
  const sets = voices.map((v) => [v.id]);
  const like = voices.map((a) => voices.map((b) => likeness(a.print, b.print)));
  for (;;) {
    let a = -1, b = -1, most = enough;
    for (let i = 0; i < sets.length; i++) for (let j = i + 1; j < sets.length; j++) if (like[i][j] >= most) { a = i; b = j; most = like[i][j]; }
    if (a < 0) return sets;
    for (let k = 0; k < sets.length; k++) if (k !== a && k !== b) like[a][k] = like[k][a] = (like[a][k] * sets[a].length + like[b][k] * sets[b].length) / (sets[a].length + sets[b].length);
    sets[a].push(...sets[b]);
    sets.splice(b, 1); like.splice(b, 1); for (const row of like) row.splice(b, 1);
  }
}
