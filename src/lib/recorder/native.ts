"use client";
import { putChunk, putSession } from "./store";
import type { EndReason, RecorderView } from "./recorder";

/** What the iPhone app says about its recorder (ios/VoiceNotes/VoiceRecorder.swift). */
export type NativeStatus = {
  phase: "idle" | "recording" | "paused" | "saving";
  held: boolean;
  activeMs: number;
  startedAt: number;
  bytes: number;
  level?: number | null;
  quietStopIn?: number | null;
};
export type NativeFinished = {
  id: string;
  startedAt: number;
  timeZone: string;
  reason: EndReason;
  parts: { id: string; mimeType: string; bytes: number; durationMs: number }[];
};

type Handler = { postMessage: (m: Record<string, unknown>) => Promise<unknown> };
function handler(): Handler | undefined {
  return (window as unknown as { webkit?: { messageHandlers?: { recorder?: Handler } } }).webkit?.messageHandlers?.recorder;
}

/** True inside the iPhone app, which records by itself so that it carries on with the phone locked. */
export function hasNativeRecorder(): boolean {
  return typeof window !== "undefined" && !!handler();
}

export async function ask<T>(what: string, more: Record<string, unknown> = {}): Promise<T> {
  const answer = await handler()!.postMessage({ ask: what, ...more });
  return (typeof answer === "string" && what !== "read" ? JSON.parse(answer) : answer) as T;
}

export function viewOf(s: NativeStatus, quietStopMs: number, at = Date.now()): RecorderView {
  return {
    recording: s.phase === "recording" || s.phase === "paused",
    paused: s.phase === "paused",
    held: s.held,
    activeMs: s.activeMs,
    at,
    startedAt: s.startedAt,
    bytes: s.bytes,
    totalBytes: s.bytes,
    part: 1,
    notice: null,
    quietStopIn: s.quietStopIn ?? null,
    quietWatch: quietStopMs ? "on" : "off",
  };
}

/** Moves one finished recording from the app into this page's storage, where the usual upload finds it. */
async function take(r: NativeFinished, userId: string): Promise<string[]> {
  for (const [part, p] of r.parts.entries()) {
    const pieces: Uint8Array<ArrayBuffer>[] = [];
    for (let offset = 0; offset < p.bytes; ) {
      const text = atob(await ask<string>("read", { id: r.id, part, offset }));
      if (!text.length) throw new Error("The recording could not be read from this iPhone.");
      const piece = new Uint8Array(text.length);
      for (let i = 0; i < text.length; i++) piece[i] = text.charCodeAt(i);
      pieces.push(piece);
      offset += piece.length;
    }
    // Not marked as finished until its sound is here, so half a recording is never sent.
    const session = {
      id: p.id, userId, startedAt: new Date(r.startedAt + r.parts.slice(0, part).reduce((ms, x) => ms + x.durationMs, 0)).toISOString(),
      timeZone: r.timeZone, mimeType: p.mimeType, part: part + 1, bytes: 0, chunks: 0, lastChunkAt: Date.now(), durationMs: p.durationMs,
    };
    await putSession({ ...session, state: "recording" });
    await putChunk(p.id, 0, new Blob(pieces, { type: p.mimeType }));
    await putSession({ ...session, bytes: p.bytes, chunks: 1, state: "stopped" });
  }
  await ask("taken", { id: r.id }); // only now may the app delete its copy
  return r.parts.map((p) => p.id);
}

/** Shows and steers the iPhone app's recorder. Used in place of Recorder, and answers the same calls. */
export class NativeRecorder {
  private last: NativeStatus = { phase: "idle", held: false, activeMs: 0, startedAt: 0, bytes: 0 };
  private shown = "";
  private collecting: Promise<void> | null = null;
  private over = false;

  constructor(
    private userId: string,
    private onView: (v: RecorderView) => void,
    private onEnded: (sessionIds: string[], reason: EndReason) => Promise<void>,
    private quietStopMs = 0,
  ) {}

  get active(): boolean { return !this.over; }
  report(): void { this.onView(viewOf(this.last, this.quietStopMs)); }
  level(): number | null { return this.last.phase === "recording" && !this.last.held ? (this.last.level ?? null) : null; }

  async start(): Promise<void> {
    try {
      this.heard(await ask<NativeStatus>("start", { quietMs: this.quietStopMs }));
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      throw why === "NotAllowed" ? new DOMException(why, "NotAllowedError") : new Error(why);
    }
  }

  /** Picks up a recording that is already there: running, paused, or finished while this page was away. */
  static async waiting(): Promise<boolean> {
    if ((await ask<NativeStatus>("status")).phase !== "idle") return true;
    return (await ask<NativeFinished[]>("finished")).length > 0;
  }
  async attach(): Promise<void> {
    const s = await ask<NativeStatus>("status");
    if (s.phase === "idle") await this.collect();
    else this.heard(s);
  }

  /** The app tells this ten times a second. The screen is only told when something on it changes; the clock runs by itself. */
  heard(s: NativeStatus): void {
    if (this.over) return;
    this.last = s;
    const now = `${s.phase} ${s.held} ${s.quietStopIn ?? ""} ${Math.floor(s.activeMs / 5000)}`;
    if (now === this.shown) return;
    this.shown = now;
    this.report();
  }

  /**
   * Takes over what the app has finished recording and sees it sent. Called by the app, also with the phone locked.
   * What could not be taken stays with the app, which asks again when it is next opened.
   */
  collect(): Promise<void> {
    return this.collecting ??= (async () => {
      const ids: string[] = [];
      let reason: EndReason = "stopped";
      try {
        for (const r of await ask<NativeFinished[]>("finished")) {
          ids.push(...await take(r, this.userId));
          reason = r.reason;
        }
      } finally {
        this.over = true;
        this.last = { ...this.last, phase: "idle" };
        this.report();
        await this.onEnded(ids, reason);
      }
    })().finally(() => { this.collecting = null; });
  }

  pause = () => this.tell("pause");
  resume = () => this.tell("resume");
  keepGoing = () => this.tell("keepGoing");
  async stop(): Promise<void> { this.tell("finish"); }
  private tell(what: string): void { void ask<NativeStatus>(what).then((s) => this.heard(s), () => {}); }
}
