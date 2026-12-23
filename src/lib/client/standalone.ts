/** Opened from a Home Screen icon as its own app, rather than in a browser. */
export function isHomeScreenApp(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}
