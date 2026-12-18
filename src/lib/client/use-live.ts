"use client";
import { useEffect, useRef } from "react";

/**
 * Keeps a screen up to date without wasting the phone's battery or data:
 * - refreshes when the app comes back to the front (the lists were otherwise stale until you left the screen);
 * - while `everyMs` is set (something is still being processed), checks again at that interval, but never
 *   while the app is in the background.
 */
export function useLive(refresh: () => unknown, everyMs: number | null) {
  const latest = useRef(refresh);
  useEffect(() => { latest.current = refresh; }, [refresh]);

  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === "visible") void latest.current(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  useEffect(() => {
    if (!everyMs) return;
    const t = setInterval(() => { if (document.visibilityState === "visible") void latest.current(); }, everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
}
