import { isHomeScreenApp } from "./standalone";

/**
 * iPhone turns the microphone off when it locks if the app was opened from its Home Screen icon, but not in Safari.
 * So there, recording is handed to Safari.
 */
export function recordsInSafari(): boolean {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) && isHomeScreenApp();
}

/** The address that makes iPhone open Safari itself. Apple does not document it, so the caller checks that it worked. */
export function safariAddress(origin: string): string {
  return `x-safari-${origin}/?record`;
}

export function openSafari(): void {
  const link = document.createElement("a");
  link.href = safariAddress(window.location.origin);
  document.body.appendChild(link);
  link.click();
  link.remove();
}
