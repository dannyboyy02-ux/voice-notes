"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRecorder } from "@/components/RecorderProvider";
import type { Heard } from "@/lib/voice-types";

type Clip = NonNullable<Heard["clip"]>;
export type Clips = { /** The voice being played. */ playing: string | null; /** Nothing plays while recording: the microphone would pick it up. */ off: boolean; toggle: (id: string, clip: Clip) => void; stop: () => void };

/**
 * Plays a few seconds of one voice at a time, on one audio element for the screen. As in the player, it starts
 * straight from the tap, waiting for nothing first: iPhone lets audio start no other way.
 */
export function useClips(fail: (text: string) => void): Clips {
  const { engaged } = useRecorder();
  const audio = useRef<HTMLAudioElement | null>(null);
  const wanted = useRef<Clip | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);

  useEffect(() => {
    const a = new Audio();
    a.preload = "none";
    audio.current = a;
    const onDetails = () => { if (wanted.current) a.currentTime = wanted.current.from_ms / 1000; };
    const onTime = () => { if (wanted.current && a.currentTime * 1000 >= wanted.current.to_ms) a.pause(); };
    // Another clip may have started since: then this one's end says nothing.
    const onStop = () => { if (a.paused || a.ended) setPlaying(null); };
    a.addEventListener("loadedmetadata", onDetails);
    a.addEventListener("timeupdate", onTime);
    a.addEventListener("pause", onStop);
    a.addEventListener("ended", onStop);
    return () => {
      a.pause();
      a.removeAttribute("src");
      a.removeEventListener("loadedmetadata", onDetails);
      a.removeEventListener("timeupdate", onTime);
      a.removeEventListener("pause", onStop);
      a.removeEventListener("ended", onStop);
    };
  }, []);

  const stop = useCallback(() => audio.current?.pause(), []);
  useEffect(() => { if (engaged) stop(); }, [engaged, stop]);

  const toggle = (id: string, clip: Clip) => {
    const a = audio.current;
    if (!a || engaged) return;
    if (playing === id) return a.pause();
    wanted.current = clip;
    setPlaying(id);
    if (a.dataset.src !== clip.url) {
      a.dataset.src = clip.url;
      a.src = `${clip.url}#t=${(clip.from_ms / 1000).toFixed(2)}`;
    } else {
      a.currentTime = clip.from_ms / 1000;
    }
    void a.play().catch((e: Error) => {
      // Stopped, or another clip was tapped: not a failure.
      if (e.name === "AbortError" || wanted.current !== clip) return;
      delete a.dataset.src; // the next tap loads it afresh
      setPlaying(null);
      fail("The audio did not play. Check the connection.");
    });
  };
  return { playing, off: engaged, toggle, stop };
}
