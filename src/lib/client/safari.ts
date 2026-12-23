import { isHomeScreenApp } from "./standalone";

/**
 * iPhone turns the microphone off when it locks if the app was opened from its Home Screen icon, but not in Safari.
 * So there, recording is handed to Safari.
 */
export function recordsInSafari(): boolean {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) && isHomeScreenApp();
}

/** The address that makes iPhone open Safari itself. Apple does not document it, so the caller checks that it worked. */
export function safariAddress(origin: string, now: number): string {
  return `x-safari-${origin}/?record=${now}`;
}

/** An address older than this is a restored tab or a bookmark, not a tap on the microphone just now. */
const FRESH_MS = 60_000;
export function askedToRecord(search: string, now: number): boolean {
  const at = Number(new URLSearchParams(search).get("record") || NaN);
  return Math.abs(now - at) < FRESH_MS;
}

export function openSafari(): void {
  const link = document.createElement("a");
  link.href = safariAddress(window.location.origin, Date.now());
  document.body.appendChild(link);
  link.click();
  link.remove();
}
