"use client";
import { useEffect } from "react";

/** Closes a sheet when Escape is pressed (a keyboard, or VoiceOver's escape gesture on iPhone). */
export function useEscape(onClose: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
}
