import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { readPieces } from "../merge";
import { readNames } from "../speakers";
import { adminDb } from "./db";
import { appUrl, need } from "./env";

/**
 * Which conversations still have to be compared with the voices of the people the owner has named. How anyone
 * sounds is worked out from the audio while comparing (voice-listen.ts) and is never kept: what is kept is the
 * name to ask about, and which names a conversation was compared with.
 */
export type Rec = {
  id: string; user_id: string; storage_path: string | null; merged_from: unknown; speakers: number | null; speaker_names: unknown; declined_names: unknown;
  /** The names it was compared with, in small letters. */
  voices_checked: string[] | null;
  voices_tries: number; voices_at: string | null;
};
export type Person = { name: string; /** Where they are heard, newest first. */ heardIn: { rec: Rec; speaker: string }[] };

/** Comparing again after this long, if the last try did not finish, and three tries at most. */
const RETRY_MS = 10 * 60_000;
const MAX_TRIES = 3;
const COLUMNS = "id, user_id, storage_path, merged_from, speakers, speaker_names, declined_names, voices_checked, voices_tries, voices_at, deleted_at, status, is_test";

/** The people named in conversations whose audio is still kept, and the conversations not yet compared with all of them, newest first. */
export async function toCompare(userId: string): Promise<{ people: Person[]; due: Rec[] }> {
  const { data, error } = await adminDb().from("recordings").select(COLUMNS).eq("user_id", userId).order("started_at", { ascending: false }).limit(1000);
  // A database from before this has nothing to compare.
  if (error) return { people: [], due: [] };
  const all = (data ?? []) as (Rec & { deleted_at: string | null; status: string; is_test: boolean })[];
  const kept = new Set(all.filter((r) => r.storage_path).map((r) => r.id));
  const usable = all.filter((r) => !r.deleted_at && !r.is_test && ["transcribed", "extracting", "ready"].includes(r.status)
    // A merged conversation's sound is in the recordings it was made from.
    && (kept.has(r.id) || readPieces(r.merged_from)?.some((p) => kept.has(p.recording_id))));
  const people = new Map<string, Person>();
  for (const rec of usable) {
    for (const [speaker, name] of Object.entries(readNames(rec.speaker_names))) {
      const person = people.get(name.toLowerCase()) ?? { name, heardIn: [] };
      person.heardIn.push({ rec, speaker });
      people.set(name.toLowerCase(), person);
    }
  }
  const due = usable.filter((r) =>
    (r.speakers ?? Infinity) > Object.keys(readNames(r.speaker_names)).length
    && [...people].some(([key, p]) => !r.voices_checked?.includes(key) && p.heardIn.some((h) => h.rec !== r))
    && r.voices_tries < MAX_TRIES && (!r.voices_at || Date.now() - Date.parse(r.voices_at) > RETRY_MS));
  return { people: [...people.values()], due };
}

// ---- Asking the listening route to work

const PASS_SECONDS = 60;
const sign = (until: string) => createHmac("sha256", need("SUPABASE_SERVICE_ROLE_KEY")).update(`voices.listen.${until}`).digest("hex");

/** A pass only this server can make, good for a minute. */
export const listenPass = (now = Date.now()) => { const until = String(now + PASS_SECONDS * 1000); return `${until}.${sign(until)}`; };
export function passIsGood(pass: string | null, now = Date.now()): boolean {
  const [, until, mac] = /^(\d{13})\.([0-9a-f]{64})$/.exec(pass ?? "") ?? [];
  if (!until || Number(until) < now || Number(until) > now + PASS_SECONDS * 1000) return false;
  return timingSafeEqual(Buffer.from(mac, "hex"), Buffer.from(sign(until), "hex"));
}

/**
 * Starts comparing if there is anything to compare. Never in the way: a failure is noted in the log, and the
 * next time the app opens it is tried again.
 */
export async function askToListen(userId: string, req?: Request): Promise<void> {
  try {
    if (!(await toCompare(userId)).due.length) return;
    const res = await fetch(`${appUrl(req)}/api/voices/listen`, { method: "POST", headers: { "x-listen-pass": listenPass() }, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) console.warn("voices: listening did not start", res.status);
  } catch (e) {
    console.warn("voices: listening did not start", e instanceof Error ? e.message : String(e));
  }
}
