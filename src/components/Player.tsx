"use client";

import { useEffect, useRef, useState } from "react";
import { clock } from "@/lib/format";
import { locate, nextSpeed, toTimeline, type Source } from "@/lib/playback";

export type PlayerState = { ready: boolean; missing: boolean; playing: boolean; ms: number; speed: number };
export type PlayerApi = PlayerState & { playAt: (ms: number) => void; toggle: () => void; skip: (byMs: number) => void; cycleSpeed: () => void };

/**
 * One audio element for a whole conversation, whatever the number of files behind it.
 * The signed links are fetched when the conversation opens, not on the first tap: iPhone Safari lets audio
 * start only directly from a tap, and waiting for a link in between would lose that.
 * Nothing plays while recording: the microphone would pick it up.
 */
export function usePlayer(sources: Source[], sign: (recordingId: string) => Promise<string | null>, totalMs: number, title: string, recording: boolean): PlayerApi {
  const audio = useRef<HTMLAudioElement | null>(null);
  const current = useRef(0);
  const urls = useRef<(string | null)[]>([]);
  const latest = useRef({ sources, speed: 1 });
  const [state, setState] = useState<PlayerState>({ ready: false, missing: false, playing: false, ms: 0, speed: 1 });
  const key = sources.map((s) => `${s.recording_id}:${s.offset_ms}`).join("|");
  useEffect(() => { latest.current = { sources, speed: state.speed }; });

  /** Plays source `i` from `localMs` into its file. Called straight from a tap, so it must not wait for anything first. */
  const go = (i: number, localMs: number) => {
    const a = audio.current;
    const url = urls.current[i];
    if (!a || !url) return;
    current.current = i;
    if (a.dataset.src !== url) {
      a.dataset.src = url;
      // The fragment asks the browser to start there; the time is set again once the file's details arrive.
      a.src = `${url}#t=${(localMs / 1000).toFixed(2)}`;
      a.addEventListener("loadedmetadata", () => { a.currentTime = localMs / 1000; }, { once: true });
    } else {
      a.currentTime = localMs / 1000;
    }
    a.playbackRate = latest.current.speed;
    void a.play().catch(() => setState((st) => ({ ...st, playing: false })));
  };
  const goRef = useRef(go);
  useEffect(() => { goRef.current = go; });

  useEffect(() => {
    let live = true;
    void Promise.all(latest.current.sources.map((s) => sign(s.recording_id).catch(() => null))).then((list) => {
      if (!live) return;
      urls.current = list;
      setState((st) => ({ ...st, ready: list.some(Boolean), missing: !list.some(Boolean) }));
    });
    return () => { live = false; };
  }, [key, sign]);

  // The element, created once and kept for the life of the screen.
  useEffect(() => {
    const a = new Audio();
    a.preload = "none";
    audio.current = a;
    const onTime = () => {
      const list = latest.current.sources;
      const i = current.current;
      const s = list[i];
      if (!s) return;
      const local = a.currentTime * 1000;
      // At the end of one recording's stretch, carry on with the next.
      if (local >= s.to_ms - 40 && i < list.length - 1) return goRef.current(i + 1, list[i + 1].from_ms);
      setState((st) => ({ ...st, ms: toTimeline(list, i, local) }));
    };
    const onPlay = () => setState((st) => ({ ...st, playing: true }));
    const onPause = () => setState((st) => ({ ...st, playing: false }));
    a.addEventListener("timeupdate", onTime);
    a.addEventListener("play", onPlay);
    a.addEventListener("pause", onPause);
    a.addEventListener("ended", onPause);
    return () => {
      a.pause();
      a.removeAttribute("src");
      a.removeEventListener("timeupdate", onTime);
      a.removeEventListener("play", onPlay);
      a.removeEventListener("pause", onPause);
      a.removeEventListener("ended", onPause);
    };
  }, [key]);

  const playAt = (ms: number) => {
    if (recording) return;
    const clamped = Math.max(0, Math.min(ms, totalMs));
    const { index, local_ms } = locate(sources, clamped);
    setState((st) => ({ ...st, ms: clamped }));
    go(index, local_ms);
  };
  const toggle = () => {
    const a = audio.current;
    if (!a) return;
    if (!a.paused) return a.pause();
    playFromHere();
  };
  /** From where it stands, or from the beginning once it has played to the end. */
  const playFromHere = () => playAt(totalMs > 0 && state.ms >= totalMs - 1000 ? 0 : state.ms);
  const skip = (byMs: number) => playAt(state.ms + byMs);
  const cycleSpeed = () => {
    const speed = nextSpeed(state.speed);
    if (audio.current) audio.current.playbackRate = speed;
    setState((st) => ({ ...st, speed }));
  };

  // The lock screen and headphones show and control the same player.
  const controls = useRef({ playAt, playFromHere, skip });
  useEffect(() => { controls.current = { playAt, playFromHere, skip }; });
  const { playing, speed } = state;
  const started = useRef(false);
  useEffect(() => {
    const media = "mediaSession" in navigator ? navigator.mediaSession : null;
    if (!media || recording || (!playing && !started.current)) return;
    started.current = true;
    media.metadata = new MediaMetadata({ title, artist: "Voice Notes", artwork: [{ src: "/icons/icon-512.png?v=3", sizes: "512x512", type: "image/png" }] });
    media.playbackState = playing ? "playing" : "paused";
    const on = (action: MediaSessionAction, run: MediaSessionActionHandler) => { try { media.setActionHandler(action, run); } catch { /* this phone does not offer that button */ } };
    on("play", () => controls.current.playFromHere());
    on("pause", () => audio.current?.pause());
    on("seekbackward", (d) => controls.current.skip(-(d.seekOffset ?? 15) * 1000));
    on("seekforward", (d) => controls.current.skip((d.seekOffset ?? 15) * 1000));
    on("seekto", (d) => { if (d.seekTime != null) controls.current.playAt(d.seekTime * 1000); });
  }, [playing, title, recording]);
  // The whole conversation's time, not that of the file behind this stretch of it. Whole seconds are enough.
  const second = Math.floor(state.ms / 1000);
  useEffect(() => {
    if (!started.current || !("mediaSession" in navigator) || totalMs <= 0) return;
    try { navigator.mediaSession.setPositionState({ duration: totalMs / 1000, position: Math.min(second, totalMs / 1000), playbackRate: speed }); } catch { /* only the lock screen's progress bar */ }
  }, [second, speed, totalMs, playing]);
  // A recording takes over: playback stops and leaves the lock screen, as it does when this screen closes.
  useEffect(() => {
    const leave = () => {
      if (!started.current || !("mediaSession" in navigator)) return;
      started.current = false;
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.playbackState = "none";
      for (const a of ["play", "pause", "seekbackward", "seekforward", "seekto"] as const) try { navigator.mediaSession.setActionHandler(a, null); } catch { /* never set */ }
    };
    if (recording) { audio.current?.pause(); leave(); }
    return leave;
  }, [recording]);

  return { ...state, ready: state.ready && !recording, playAt, toggle, skip, cycleSpeed };
}

const icon = { width: 22, height: 22, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };

/** The bar pinned at the top of a conversation: skip back, play/pause, skip ahead, time, speed, and a scrubber. */
export function PlayerBar({ player, totalMs }: { player: PlayerApi; totalMs: number }) {
  if (player.missing) return null;
  return (
    <div className="player" role="group" aria-label="Audio" data-testid="player">
      <div className="player-row">
        <button className="icon-btn" onClick={() => player.skip(-15_000)} disabled={!player.ready} aria-label="Back 15 seconds">
          <svg {...icon}><path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 4v5h5" /><text x="12" y="15.5" fontSize="7" textAnchor="middle" fill="currentColor" stroke="none">15</text></svg>
        </button>
        <button className="icon-btn play" onClick={player.toggle} disabled={!player.ready} aria-label={player.playing ? "Pause" : "Play"} data-testid="player-toggle">
          {player.playing
            ? <svg {...icon}><path d="M8 5v14M16 5v14" /></svg>
            : <svg {...icon}><path d="M7 4l13 8-13 8z" fill="currentColor" /></svg>}
        </button>
        <button className="icon-btn" onClick={() => player.skip(15_000)} disabled={!player.ready} aria-label="Ahead 15 seconds">
          <svg {...icon}><path d="M21 12a9 9 0 1 1-3-6.7" /><path d="M21 4v5h-5" /><text x="12" y="15.5" fontSize="7" textAnchor="middle" fill="currentColor" stroke="none">15</text></svg>
        </button>
        <span className="player-time small" data-testid="player-time">{clock(player.ms)} / {clock(totalMs)}</span>
        <button className="btn small secondary player-speed" onClick={player.cycleSpeed} aria-label={`Speed ${player.speed} times`} data-testid="player-speed">{player.speed}×</button>
      </div>
      <input
        className="player-scrub"
        type="range"
        min={0}
        max={Math.max(1, totalMs)}
        step={1000}
        value={Math.min(player.ms, totalMs)}
        onChange={(e) => player.playAt(Number(e.target.value))}
        disabled={!player.ready}
        aria-label="Position"
      />
    </div>
  );
}
