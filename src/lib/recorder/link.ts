"use client";
import { getConfig } from "../client/supabase";
import type { RecorderView } from "./recorder";

/**
 * On an iPhone the Home Screen app is what you look at, and a Safari tab is what records (see lib/client/safari.ts).
 * iPhone gives the two separate storage, so they talk through Supabase Realtime on a channel named after a random
 * id that the app hands to Safari as it opens it. Only the state of the recorder and button presses pass through:
 * never audio, words or titles. Nothing is stored.
 */
export type FromSafari = { kind: "recording"; view: RecorderView } | { kind: "sending" } | { kind: "done" } | { kind: "unsent" };
export type FromApp = { ask: "state" | "pause" | "resume" | "stop" | "keepGoing" };

type Link<Out> = { say: (message: Out) => void; close: () => void };

function openLink<Out extends object, In>(id: string, side: "app" | "safari", hear: (message: In) => void, ready: () => void): Link<Out> {
  let closed = false;
  let say: (message: Out) => void = () => {};
  let disconnect = () => {};
  void (async () => {
    const cfg = await getConfig();
    const { RealtimeClient } = await import("@supabase/supabase-js");
    if (closed || !cfg.supabaseUrl || !cfg.supabaseAnonKey) return;
    const client = new RealtimeClient(`${cfg.supabaseUrl}/realtime/v1`, { params: { apikey: cfg.supabaseAnonKey } });
    disconnect = () => void client.disconnect();
    const channel = client.channel(`recording-${id}`);
    channel.on("broadcast", { event: side === "app" ? "from-safari" : "from-app" }, (m) => { if (!closed) hear(m.payload as In); });
    channel.subscribe((status) => {
      if (closed || status !== "SUBSCRIBED") return;
      say = (message) => void channel.send({ type: "broadcast", event: `from-${side}`, payload: message }).catch(() => {});
      ready();
    });
  })().catch(() => { /* no connection: each side carries on without the other */ });
  return { say: (message) => { if (!closed) say(message); }, close: () => { closed = true; disconnect(); } };
}

/** How often Safari repeats itself while recording, so the app can tell a quiet link from a dead one. */
const REPEAT_MS = 5000;
export const SILENT_MS = 15_000;

/** Safari's end: says what the recorder is doing and passes on the app's button presses. */
export class SafariEnd {
  private last: FromSafari | null = null;
  private saidAt = 0;
  private link: Link<FromSafari>;
  private repeat: ReturnType<typeof setInterval>;

  constructor(id: string, press: (what: Exclude<FromApp["ask"], "state">) => void) {
    const again = () => { if (this.last) this.say(this.last); };
    this.link = openLink<FromSafari, FromApp>(id, "safari", (m) => { if (m.ask === "state") again(); else press(m.ask); }, again);
    this.repeat = setInterval(() => { if (this.last?.kind === "recording" && Date.now() - this.saidAt >= REPEAT_MS - 500) again(); }, REPEAT_MS);
  }
  tell(now: FromSafari): void {
    const before = this.last;
    this.last = now;
    // The clock and sizes move all the time and can wait for the next repeat; anything you would notice cannot.
    const same = before?.kind === "recording" && now.kind === "recording"
      && (["paused", "held", "notice", "part"] as const).every((k) => before.view[k] === now.view[k])
      && (before.view.quietStopIn === null) === (now.view.quietStopIn === null);
    if (!same) this.say(now);
  }
  close(): void { clearInterval(this.repeat); this.link.close(); }
  private say(m: FromSafari) { this.saidAt = Date.now(); this.link.say(m); }
}

/** The app's end. Asks where things stand as soon as it is connected. */
export function openAppEnd(id: string, hear: (message: FromSafari) => void): Link<FromApp> {
  const link: Link<FromApp> = openLink<FromApp, FromSafari>(id, "app", hear, () => link.say({ ask: "state" }));
  return link;
}
