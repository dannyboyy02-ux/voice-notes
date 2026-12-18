"use client";
import type { SupabaseClient } from "@supabase/supabase-js";
import { api } from "./supabase";

type Rec = { id: string; storage_path: string | null };

/**
 * Deleting a recording. With Trash available it is only marked deleted and can be restored for 30 days;
 * on a database without the Trash column it is erased at once.
 */
export async function deleteRecording(db: SupabaseClient, rec: Rec, trash: boolean): Promise<string | null> {
  if (trash) {
    const { error } = await db.from("recordings").update({ deleted_at: new Date().toISOString() }).eq("id", rec.id);
    return error ? error.message : null;
  }
  return eraseRecording(db, rec);
}

export async function restoreRecording(db: SupabaseClient, id: string): Promise<string | null> {
  const { error } = await db.from("recordings").update({ deleted_at: null }).eq("id", id);
  return error ? error.message : null;
}

/** Erases a recording for good: its audio file, then its row. Its transcript and items go with the row. */
export async function eraseRecording(db: SupabaseClient, rec: Rec): Promise<string | null> {
  // The server deletes the speech service's copy of the transcript first (best effort: an erase is never blocked by it).
  await api(`/api/recordings/${rec.id}/action`, { action: "forget" }).catch(() => {});
  if (rec.storage_path) {
    // If the audio cannot be removed, stop: deleting the row anyway would leave a file nothing points to.
    const gone = await db.storage.from("audio").remove([rec.storage_path]);
    if (gone.error) return `the audio could not be removed (${gone.error.message})`;
  }
  const { error } = await db.from("recordings").delete().eq("id", rec.id);
  return error ? error.message : null;
}
