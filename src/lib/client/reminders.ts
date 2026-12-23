"use client";
import type { SupabaseClient } from "@supabase/supabase-js";
import { reminderTitle } from "../format";

/**
 * Reminders inside the iPhone app. Web notifications do not reach a page there, so the app shows them itself
 * (ios/VoiceNotes/Reminders.swift): the page hands over what is coming, and iPhone shows each at its time,
 * also with the app closed or without a connection.
 */
export type NativeReminders = "on" | "off" | "denied";
type Handler = { postMessage: (m: Record<string, unknown>) => Promise<unknown> };
function handler(): Handler | undefined {
  return (window as unknown as { webkit?: { messageHandlers?: { reminders?: Handler } } }).webkit?.messageHandlers?.reminders;
}

/** False in a browser, and in an iPhone app installed before it could show reminders. */
export const hasNativeReminders = (): boolean => typeof window !== "undefined" && !!handler();

export async function askReminders(ask: "state" | "on" | "off" | "test" | "set", more: Record<string, unknown> = {}): Promise<NativeReminders> {
  return (await handler()!.postMessage({ ask, ...more })) as NativeReminders;
}

/** iPhone keeps at most 64 for an app. The rest are handed over as these pass. */
const MOST = 60;
let latest = 0;

/** Hands over every reminder still to come, in place of what was handed over before. A look-up that failed changes nothing. */
export async function syncReminders(db: SupabaseClient, trash: boolean): Promise<void> {
  if (!hasNativeReminders()) return;
  const turn = ++latest;
  // The same ones the server sends to other phones (claim_due_reminders in supabase/setup.sql).
  const { data, error } = await db.from("items").select(`id, text, due_at, recording_id${trash ? ", recording:recordings(deleted_at)" : ""}`)
    .eq("type", "reminder").eq("state", "active").eq("is_test", false).is("apple_sent_at", null)
    .gt("due_at", new Date().toISOString()).order("due_at").limit(200);
  if (error || turn !== latest) return; // a newer look-up is on its way
  const rows = (data ?? []) as unknown as { id: string; text: string; due_at: string; recording_id: string | null; recording?: { deleted_at: string | null } | null }[];
  const reminders = rows.filter((r) => !r.recording?.deleted_at).slice(0, MOST)
    .map((r) => ({ id: r.id, title: reminderTitle(r), body: r.text, at: new Date(r.due_at).getTime() }));
  await askReminders("set", { reminders: JSON.stringify(reminders) }).catch(() => {});
}

/** Signed out: nothing of the owner's is shown on this phone any more. */
export async function forgetReminders(): Promise<void> {
  latest++;
  if (hasNativeReminders()) await askReminders("set", { reminders: "[]" }).catch(() => {});
}
