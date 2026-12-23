import { isHomeScreenApp } from "./standalone";

/**
 * iPhone turns the microphone off when it locks if the app was opened from its Home Screen icon, but not in Safari.
 * So there, recording is handed to Safari.
 */
export function recordsInSafari(): boolean {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) && isHomeScreenApp();
}

/** The address that makes iPhone open Safari itself. Apple does not document it, so the caller checks that it worked. */
export function safariAddress(origin: string, now: number, link: string): string {
  return `x-safari-${origin}/?record=${now}#${link}`;
}

/** An address older than this is a restored tab or a bookmark, not a tap on the microphone just now. */
const FRESH_MS = 60_000;
export function askedToRecord(search: string, now: number): boolean {
  const at = Number(new URLSearchParams(search).get("record") || NaN);
  return Math.abs(now - at) < FRESH_MS;
}

/** The name of the channel to the app that opened this tab. After the #, so it is never sent to a server with the page. */
export function linkFrom(hash: string): string | null {
  return /^#([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.exec(hash)?.[1] ?? null;
}

export function openSafari(id: string): void {
  const link = document.createElement("a");
  link.href = safariAddress(window.location.origin, Date.now(), id);
  document.body.appendChild(link);
  link.click();
  link.remove();
}
