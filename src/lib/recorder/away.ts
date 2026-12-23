/**
 * What happens to a recording while the phone is locked or another app is in front.
 *
 * iPhone decides whether a web app's microphone stays on then; the page is not asked. In WebKit the answer
 * depends on the program hosting the page (RealtimeMediaSourceCenter::shouldInterruptAudioOnPageVisibilityChange),
 * and it can change with an iOS update. So nothing here assumes an answer: the recorder measures how much audio
 * really arrived, tells the owner, and remembers the result for the hint on the Record screen.
 */

/** With the microphone off for longer than this, the recording is saved and ended rather than picked up again. */
export const HOLD_LIMIT_MS = 10 * 60_000;
/** Shorter absences say too little about whether the microphone stayed on. */
export const AWAY_REPORT_MS = 10_000;

/**
 * How much of an absence is missing from the recording, judged by the size of the audio that arrived.
 * `spanMs` runs from the last audio received before leaving to the last received after coming back.
 */
export function missingMs(spanMs: number, bytes: number, bytesPerMs: number): number {
  if (spanMs <= 0 || bytesPerMs <= 0) return 0;
  const missing = spanMs - bytes / bytesPerMs;
  // Speech and silence compress differently, so a modest shortfall is not a gap.
  return missing < Math.max(3_000, spanMs * 0.3) ? 0 : Math.round(Math.min(missing, spanMs));
}

export type AwayResult = "kept" | "lost";
const KEY = "voice-notes-away";

export function readAwayResult(): AwayResult | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === "kept" || v === "lost" ? v : null;
  } catch {
    return null;
  }
}
export function saveAwayResult(r: AwayResult): void {
  try { localStorage.setItem(KEY, r); } catch { /* only the hint on the Record screen depends on it */ }
}
