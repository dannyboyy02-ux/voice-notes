/**
 * Where a moment of a conversation is in its audio. A plain recording is one file; a merged conversation plays
 * the stretch each original contributes, one after another, on one timeline (see src/lib/merge.ts).
 */
import type { AudioPiece } from "./merge";

export type Source = { recording_id: string; offset_ms: number; from_ms: number; to_ms: number };

/** The audio sources of a conversation, in timeline order. */
export function sourcesFor(rec: { id: string; duration_ms: number | null }, pieces: AudioPiece[] | null): Source[] {
  if (pieces?.length) return pieces.map((p) => ({ recording_id: p.recording_id, offset_ms: p.offset_ms, from_ms: p.from_ms, to_ms: p.to_ms }));
  return [{ recording_id: rec.id, offset_ms: 0, from_ms: 0, to_ms: rec.duration_ms ?? Number.MAX_SAFE_INTEGER }];
}

/** Which source plays a moment of the conversation, and where in that file. Moments in a gap play from the next source. */
export function locate(sources: Source[], ms: number): { index: number; local_ms: number } {
  for (let i = 0; i < sources.length; i++) {
    const s = sources[i];
    const start = s.offset_ms + s.from_ms;
    const end = s.offset_ms + s.to_ms;
    if (ms < end || i === sources.length - 1) return { index: i, local_ms: Math.min(Math.max(ms, start), end) - s.offset_ms };
  }
  return { index: 0, local_ms: 0 };
}

/** The conversation moment a position in one source's file stands for. */
export function toTimeline(sources: Source[], index: number, local_ms: number): number {
  return (sources[index]?.offset_ms ?? 0) + local_ms;
}

/** The line being spoken at a moment: the last line that began at or before it (lines are in time order). */
export function currentLine(starts: number[], ms: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid] <= ms) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found;
}

export const SPEEDS = [1, 1.25, 1.5, 2] as const;
export const nextSpeed = (s: number) => SPEEDS[(SPEEDS.indexOf(s as (typeof SPEEDS)[number]) + 1) % SPEEDS.length];
