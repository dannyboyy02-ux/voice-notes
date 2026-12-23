"use client";
import type { RecorderView } from "./recorder";

/** Seconds of silence in the loop. Long, so the phone seldom has to start it over. */
const LOOP_S = 30;

/** A silent sound file: 8 kHz, 8 bits, one channel. */
export function silentWav(seconds: number): Uint8Array<ArrayBuffer> {
  const rate = 8000;
  const size = rate * seconds;
  const bytes = new Uint8Array(44 + size).fill(128, 44); // 128 is the middle of the 8-bit range: no sound
  const v = new DataView(bytes.buffer);
  const text = (at: number, s: string) => [...s].forEach((c, i) => { bytes[at + i] = c.charCodeAt(0); });
  text(0, "RIFF"); v.setUint32(4, 36 + size, true); text(8, "WAVEfmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
  text(36, "data"); v.setUint32(40, size, true);
  return bytes;
}

/** What the band says. "Recording" only while audio is really being recorded. */
export function bandText(v: Pick<RecorderView, "paused" | "held">): { title: string; artist: string } {
  if (v.paused) return { title: "Paused", artist: "Voice Notes" };
  if (v.held) return { title: "Microphone off", artist: "Open the app to resume" };
  return { title: "Recording", artist: "Voice Notes" };
}

/**
 * Puts the recording in the phone's own lock-screen band, with its Pause and Play buttons.
 *
 * iPhone gives that band to a web app only while it plays sound, not while it records, so a silent loop plays
 * alongside the recording. The loop runs when the recording runs and stops when it stops, because the band
 * takes its Pause or Play button from the loop.
 *
 * navigator.mediaSession.playbackState is left alone on purpose: in WebKit, setting it to "playing" makes a
 * phone call press Pause on the page, and the recording would then stay paused after the call.
 */
export class LockBand {
  private audio: HTMLAudioElement | null = null;
  private url = "";
  private shown = "";
  /** The same silence as a live stream, for a recording that started without a tap. */
  private engine: AudioContext | null = null;

  constructor(private controls: { pause: () => void; resume: () => void }) {}

  /** Call inside the tap that starts the recording, if there is one: iPhone lets a sound file start only from a tap. */
  begin(): void {
    if (this.audio || !("mediaSession" in navigator)) return;
    this.url = URL.createObjectURL(new Blob([silentWav(LOOP_S)], { type: "audio/wav" }));
    this.audio = new Audio(this.url);
    this.audio.loop = true;
    // Before the first sound: otherwise iPhone takes the loop's own 30 seconds as the length and keeps showing them.
    this.place(0);
    this.play();
  }

  /** Called with every recorder update, so a loop the phone has stopped by itself is started again. */
  show(v: RecorderView): void {
    if (!this.audio) return;
    const media = navigator.mediaSession;
    const running = !v.paused && !v.held;
    if (running && this.audio.paused) this.play();
    if (!running && !this.audio.paused) this.audio.pause();
    const text = bandText(v);
    if (this.shown !== text.title) {
      this.shown = text.title;
      media.metadata = new MediaMetadata({ ...text, artwork: [{ src: "/icons/icon-512.png?v=3", sizes: "512x512", type: "image/png" }] });
      this.on("play", this.controls.resume);
      this.on("pause", this.controls.pause);
    }
    const position = (v.activeMs + (running ? Date.now() - v.at : 0)) / 1000;
    this.place(position);
  }

  /** Recording is over but not sent yet. The loop plays on, because iPhone stops a Safari tab that is out of sight and silent. */
  saving(): void {
    if (!this.audio || this.shown === "Saving") return;
    this.shown = "Saving";
    navigator.mediaSession.metadata = new MediaMetadata({ title: "Saving", artist: "Voice Notes", artwork: [{ src: "/icons/icon-512.png?v=3", sizes: "512x512", type: "image/png" }] });
    this.on("play", null);
    this.on("pause", null);
    if (this.audio.paused) this.play();
  }

  end(): void {
    if (!this.audio) return;
    this.audio.pause();
    this.audio.removeAttribute("src");
    this.audio.srcObject = null;
    void this.engine?.close().catch(() => {});
    this.engine = null;
    this.audio = null;
    URL.revokeObjectURL(this.url);
    this.shown = "";
    navigator.mediaSession.metadata = null;
    this.on("play", null);
    this.on("pause", null);
    try { navigator.mediaSession.setPositionState(); } catch { /* only the band's clock */ }
  }

  /** A recording has no end, so the band is given the time so far and no length. */
  private place(seconds: number) {
    try { navigator.mediaSession.setPositionState({ duration: Infinity, position: Math.max(0, seconds), playbackRate: 1 }); } catch { /* only the band's clock */ }
  }
  private play() {
    void this.audio?.play().catch((e: Error) => {
      // Anything else is tried again at the next update.
      if (e.name === "NotAllowedError") this.goLive();
    });
  }
  /**
   * Refused for want of a tap. While the page is using the microphone, WebKit does let a live stream play without one
   * (MediaElementSession::playbackStateChangePermitted), and shows it in the band because the band has a title and buttons.
   */
  private goLive() {
    if (!this.audio || this.engine || typeof AudioContext === "undefined") return;
    try {
      this.engine = new AudioContext();
      const out = this.engine.createMediaStreamDestination();
      const silence = this.engine.createConstantSource();
      silence.offset.value = 0;
      silence.connect(out);
      silence.start();
      void this.engine.resume().catch(() => {});
      this.audio.removeAttribute("src");
      this.audio.srcObject = out.stream;
    } catch { /* no band; the recording itself does not need it */ }
  }
  private on(action: MediaSessionAction, run: (() => void) | null) {
    try { navigator.mediaSession.setActionHandler(action, run); } catch { /* this phone does not offer that button */ }
  }
}
