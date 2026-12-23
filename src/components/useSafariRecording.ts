"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { recordsInSafari } from "@/lib/client/safari";
import { getSupabase } from "@/lib/client/supabase";
import { openAppEnd, SILENT_MS, type FromApp } from "@/lib/recorder/link";
import type { RecorderView } from "@/lib/recorder/recorder";

const KEY = "voice-notes-safari";
const LONGEST_MS = 12 * 3600_000;
type Handed = { id: string; at: number };
function handed(): Handed | null {
  try {
    const h = JSON.parse(localStorage.getItem(KEY) ?? "null") as Handed | null;
    return h && Date.now() - h.at < LONGEST_MS ? h : null;
  } catch { return null; }
}
const forget = () => { try { localStorage.removeItem(KEY); } catch { /* gone at the next one */ } };

/**
 * In the Home Screen app: shows and steers the recording that Safari is making. `note` puts a line on the Record
 * screen ("" clears it) and `arrived` is called when there may be a new conversation to list.
 */
export function useSafariRecording(note: (text: string) => void, arrived: () => void) {
  const [remote, setRemote] = useState<RecorderView | null>(null);
  const link = useRef<ReturnType<typeof openAppEnd> | null>(null);
  const heardAt = useRef(0);
  const sawRecording = useRef(false); // since this connection was made

  const disconnect = useCallback(() => { link.current?.close(); link.current = null; }, []);

  const connect = useCallback(() => {
    disconnect();
    const h = handed();
    if (!h || !recordsInSafari()) return;
    heardAt.current = Date.now();
    sawRecording.current = false;
    link.current = openAppEnd(h.id, (m) => {
      heardAt.current = Date.now();
      if (m.kind === "recording") { sawRecording.current = true; note(""); return setRemote(m.view); }
      setRemote(null);
      if (m.kind === "sending") return note("Finished. It appears here once Safari has sent it.");
      note(m.kind === "unsent" ? "The recording is saved in Safari but could not be sent. Open Safari to try again." : "");
      forget();
      disconnect();
      arrived();
    });
  }, [disconnect, note, arrived]);

  // iPhone cuts connections while the app is away, so each return starts a fresh one.
  useEffect(() => {
    const onVisibility = () => { if (document.visibilityState === "visible") connect(); else disconnect(); };
    document.addEventListener("visibilitychange", onVisibility);
    onVisibility();
    return () => { document.removeEventListener("visibilitychange", onVisibility); disconnect(); };
  }, [connect, disconnect]);

  // No word from Safari: either it has finished and gone, or it cannot be reached.
  useEffect(() => {
    const t = setInterval(() => {
      if (!link.current || Date.now() - heardAt.current < SILENT_MS) return;
      heardAt.current = Infinity; // said once, until it is heard from again
      const h = handed();
      setRemote(null);
      void (async () => {
        const { data } = await (await getSupabase()).from("recordings").select("id").gte("created_at", new Date(h?.at ?? 0).toISOString()).limit(1);
        if (data?.length && !sawRecording.current) { forget(); disconnect(); note(""); arrived(); } else note("Safari is not answering. If you are still recording, open Safari to finish.");
      })().catch(() => {});
    }, 2000);
    return () => clearInterval(t);
  }, [disconnect, note, arrived]);

  /** Names the recording Safari is about to make. */
  const handOver = useCallback((): string => {
    const id = crypto.randomUUID();
    try { localStorage.setItem(KEY, JSON.stringify({ id, at: Date.now() } satisfies Handed)); } catch { /* Safari still records; the app just cannot show it */ }
    return id;
  }, []);
  const ask = useCallback((what: FromApp["ask"]) => link.current?.say({ ask: what }), []);
  return { remote, handOver, ask, forget };
}
