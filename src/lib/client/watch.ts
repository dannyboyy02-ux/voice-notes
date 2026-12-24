"use client";
import { ask, hasNativeRecorder } from "../recorder/native";

/** What the iPhone app says about recordings made on the Apple Watch (ios/VoiceNotes/WatchLink.swift). */
export type WatchStatus = {
  connected: boolean;
  /** It was connected, and the server no longer accepts that sign-in. */
  needsSignIn: boolean;
  email?: string;
  waiting: { id: string; startedAt: number; state: "arriving" | "uploading" | "waiting"; problem?: string }[];
};

/** Null outside the iPhone app, and in an iPhone app from before it knew the watch. */
export async function watchStatus(): Promise<WatchStatus | null> {
  if (!hasNativeRecorder()) return null;
  return ask<WatchStatus>("watchStatus").catch(() => null);
}
/** Opens the iPhone app's own password box. The password never passes through this page. */
export const connectWatch = (email: string) => ask<WatchStatus>("watchConnect", { email });
export const retryWatch = () => ask<WatchStatus>("watchRetry");
/** Signing out covers the watch too: the iPhone app drops its own sign-in before this page's is ended. */
export async function forgetWatch(): Promise<void> {
  if (hasNativeRecorder()) await ask("watchForget").catch(() => {});
}
