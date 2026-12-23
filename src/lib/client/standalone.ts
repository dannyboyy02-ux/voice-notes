/** Opened from a Home Screen icon as its own app, rather than in a browser. */
export function isHomeScreenApp(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** Running inside the iPhone app (ios/), which names itself in the user agent and keeps the microphone on when the phone locks. */
export function inIPhoneApp(): boolean {
  return /\bVoiceNotesApp\//.test(navigator.userAgent);
}
