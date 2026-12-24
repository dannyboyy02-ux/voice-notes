"use client";
import { ask, hasNativeRecorder } from "../recorder/native";
import { api } from "./supabase";

/** What the iPhone app says about recordings made on the Apple Watch (ios/VoiceNotes/WatchLink.swift). */
export type WatchStatus = {
  /** The watch app is on a watch paired with this iPhone. */
  installed: boolean;
  /** The iPhone app can send recordings by itself. */
  connected: boolean;
  waiting: { id: string; startedAt: number; state: "arriving" | "uploading" | "waiting"; problem?: string }[];
};

/** Null outside the iPhone app, and in an iPhone app from before it knew the watch. */
async function watchStatus(): Promise<WatchStatus | null> {
  if (!hasNativeRecorder()) return null;
  return ask<WatchStatus>("watchStatus").catch(() => null);
}

const PAUSE_MS = 60_000;
let tried = 0;
let connecting: Promise<WatchStatus | null> | null = null;
/**
 * How things stand with the watch, connecting it first where that is needed. The owner is signed in here, so the
 * iPhone app is given a sign-in of its own without asking for anything. After a failure it waits a minute, unless told not to.
 */
export function watch(now = false): Promise<WatchStatus | null> {
  return connecting ??= (async () => {
    const status = await watchStatus();
    if (!status?.installed || status.connected || (!now && Date.now() - tried < PAUSE_MS)) return status;
    tried = Date.now();
    try {
      const { status: http, data } = await api<{ code?: string }>("/api/watch-session");
      return http === 200 && data.code ? await ask<WatchStatus>("watchConnect", { code: data.code }) : status;
    } catch { return status; }
  })().finally(() => { connecting = null; });
}
export async function retryWatch(): Promise<WatchStatus | null> {
  const status = await watch(true);
  return status?.connected ? ask<WatchStatus>("watchRetry").catch(() => status) : status;
}
/** Signing out covers the watch too: the iPhone app drops its own sign-in before this page's is ended. */
export async function forgetWatch(): Promise<void> {
  // Not again until someone has signed in, and not crossing a sign-in that is being made right now.
  tried = Infinity;
  await connecting;
  if (hasNativeRecorder()) await ask("watchForget").catch(() => {});
}
