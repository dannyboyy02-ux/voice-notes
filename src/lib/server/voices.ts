import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cleanName, readNames, type SpeakerNames } from "../speakers";
import { asksOf, peopleOf, type KnownVoice, type Print } from "../voices";
import type { Heard, Who } from "../voice-types";
import { adminDb, AUDIO_BUCKET } from "./db";
import { appUrl, need } from "./env";

/**
 * The voices heard in the owner's conversations, one row per speaker, and what the owner says about them.
 * Listening itself happens in voice-listen.ts, behind /api/voices/listen, so only that route carries the model.
 *
 * Who a voice belongs to is read from its conversation (recordings.speaker_names), never kept twice; only when
 * a conversation is deleted for good does the database write the name onto the voice (supabase/setup.sql).
 */
export type StoredClip = { recording_id: string; from_ms: number; to_ms: number; text: string };
type VoiceRow = { id: string; name: string | null; source_recording_id: string | null; speaker: string; voiceprint: string; ms: number; sure: boolean; clip: StoredClip | null; declined: string[] | null };
type RecRow = { id: string; title: string | null; started_at: string; deleted_at: string | null; merged_into: string | null; storage_path: string | null; speaker_names: unknown };
type Voice = KnownVoice & { row: VoiceRow; rec: RecRow | null };

const LINK_SECONDS = 3600;

function unpack(text: string): Print {
  const bytes = Buffer.from(text, "base64");
  const out = new Float32Array(bytes.length >> 2);
  for (let i = 0; i < out.length; i++) out[i] = bytes.readFloatLE(i * 4);
  return out;
}

/** Every voice with the name its conversation gives it now, and every conversation. Null on a database from before voices. */
async function load(userId: string): Promise<{ voices: Voice[]; recs: Map<string, RecRow> } | null> {
  const db = adminDb();
  const [v, r] = await Promise.all([
    db.from("voices").select("id, name, source_recording_id, speaker, voiceprint, ms, sure, clip, declined").eq("user_id", userId).order("created_at", { ascending: false }).limit(1000),
    db.from("recordings").select("id, title, started_at, deleted_at, merged_into, storage_path, speaker_names").eq("user_id", userId).order("started_at", { ascending: false }).limit(1000),
  ]);
  // 42703 and PGRST204: the columns of the current supabase/setup.sql are not there yet.
  if (v.error && ["42703", "PGRST204", "42P01", "PGRST205"].includes(v.error.code ?? "")) return null;
  if (v.error ?? r.error) throw new Error((v.error ?? r.error)!.message);
  const recs = new Map(((r.data ?? []) as RecRow[]).map((x) => [x.id, x]));
  const rows = (v.data ?? []) as VoiceRow[];
  const listened = new Set(rows.map((x) => x.source_recording_id));
  const voices = rows.flatMap((row): Voice[] => {
    const rec = row.source_recording_id ? recs.get(row.source_recording_id) ?? null : null;
    // Once a merged conversation has been listened to, it speaks for the originals it was made from.
    if (rec?.merged_into && listened.has(rec.merged_into)) return [];
    const name = rec ? readNames(rec.speaker_names)[row.speaker] ?? null : row.name;
    return [{ id: row.id, name, print: unpack(row.voiceprint), ms: row.ms, sure: row.sure, declined: row.declined ?? [], row, rec }];
  });
  return { voices, recs };
}

/** Everyone still to be named and everyone named. With a recording, only who was recognized in it. */
export async function who(userId: string, recordingId?: string): Promise<Who> {
  const all = await load(userId);
  if (!all) return { asks: [], people: [] };
  // In Trash, a voice the owner named still helps to recognize that person; nothing is asked about the others.
  const voices = all.voices.filter((v) => v.name || (v.rec && !v.rec.deleted_at));
  const byId = new Map(voices.map((v) => [v.id, v]));
  const wanted = (id: string) => !recordingId || byId.get(id)!.row.source_recording_id === recordingId;
  const asks = asksOf(voices)
    .map((a) => ({ name: a.name, voices: a.ids.filter(wanted).map((id) => byId.get(id)!) }))
    .filter((a) => a.voices.length && (!recordingId || a.name));

  const paths = new Map<string, string>();
  for (const v of asks.flatMap((a) => a.voices)) {
    const rec = v.row.clip ? all.recs.get(v.row.clip.recording_id) : undefined;
    if (rec?.storage_path?.startsWith(`${userId}/`) && !rec.storage_path.includes("..")) paths.set(rec.id, rec.storage_path);
  }
  const urls = new Map<string, string>();
  if (paths.size) {
    const { data } = await adminDb().storage.from(AUDIO_BUCKET).createSignedUrls([...paths.values()], LINK_SECONDS);
    for (const link of data ?? []) if (link.signedUrl && link.path) urls.set(link.path, link.signedUrl);
  }
  const heard = ({ row, rec }: Voice): Heard => {
    const url = row.clip ? urls.get(paths.get(row.clip.recording_id) ?? "") : undefined;
    return {
      id: row.id, recordingId: row.source_recording_id!, speaker: row.speaker, title: rec!.title, startedAt: rec!.started_at,
      clip: url ? { url, from_ms: row.clip!.from_ms, to_ms: row.clip!.to_ms } : null, quote: row.clip?.text || null,
    };
  };
  const people = recordingId ? [] : peopleOf(voices).map(({ name }) => ({
    name,
    conversations: [...all.recs.values()].filter((r) => !r.deleted_at && Object.values(readNames(r.speaker_names)).some((n) => same(n, name))).length,
  }));
  return {
    asks: asks.map((a) => ({ name: a.name, voices: a.voices.map(heard).sort((a, b) => b.startedAt.localeCompare(a.startedAt)) }))
      .sort((a, b) => b.voices.length - a.voices.length || b.voices[0].startedAt.localeCompare(a.voices[0].startedAt)),
    people: people.sort((a, b) => a.name.localeCompare(b.name)),
  };
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const check = (r: { error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); };

async function voicesOf(userId: string, ids: string[]): Promise<VoiceRow[]> {
  if (!ids.length) return [];
  const { data, error } = await adminDb().from("voices").select("id, name, source_recording_id, speaker, declined").eq("user_id", userId).in("id", ids);
  if (error) throw new Error(error.message);
  return (data ?? []) as VoiceRow[];
}

/** Changes the names on one conversation, starting from the names it has at this moment. */
async function changeNames(userId: string, recordingId: string, change: (names: SpeakerNames) => SpeakerNames) {
  const db = adminDb();
  const { data, error } = await db.from("recordings").select("speaker_names").eq("id", recordingId).eq("user_id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  if (data) check(await db.from("recordings").update({ speaker_names: change(readNames(data.speaker_names)) }).eq("id", recordingId).eq("user_id", userId));
}

/** The owner said who these voices are: the name is filled in on each of their conversations. */
export async function nameVoices(userId: string, raw: string, ids: string[], not: string[]): Promise<void> {
  const name = cleanName(raw);
  if (!name) throw new Error("no name");
  const rows = await voicesOf(userId, ids.filter((id) => !not.includes(id)));
  const byRecording = new Map<string, string[]>();
  for (const r of rows) if (r.source_recording_id) byRecording.set(r.source_recording_id, [...(byRecording.get(r.source_recording_id) ?? []), r.speaker]);
  await Promise.all([...byRecording].map(([id, speakers]) => changeNames(userId, id, (names) => ({ ...names, ...Object.fromEntries(speakers.map((s) => [s, name])) }))));
  await decline(userId, not, name);
}

/** These voices are not this person; without a name, they are never asked about again. */
export async function decline(userId: string, ids: string[], name: string | null): Promise<void> {
  const word = name === null ? "*" : cleanName(name).toLowerCase();
  if (!word) return;
  await Promise.all((await voicesOf(userId, ids)).map(async (r) =>
    check(await adminDb().from("voices").update({ declined: [...new Set([...(r.declined ?? []), word])] }).eq("id", r.id).eq("user_id", userId))));
}

/** Everywhere the first name is used, the second is put. */
export async function renamePerson(userId: string, from: string, raw: string): Promise<void> {
  const to = cleanName(raw);
  if (!to) throw new Error("no name");
  const db = adminDb();
  const { data, error } = await db.from("recordings").select("id, speaker_names").eq("user_id", userId).not("speaker_names", "is", null);
  if (error) throw new Error(error.message);
  const using = ((data ?? []) as { id: string; speaker_names: unknown }[]).filter((r) => Object.values(readNames(r.speaker_names)).some((n) => same(n, from)));
  await Promise.all(using.map((r) => changeNames(userId, r.id, (names) => Object.fromEntries(Object.entries(names).map(([k, n]) => [k, same(n, from) ? to : n])))));
  const kept = await db.from("voices").select("id, name").eq("user_id", userId).not("name", "is", null);
  if (kept.error) throw new Error(kept.error.message);
  const ids = ((kept.data ?? []) as { id: string; name: string }[]).filter((v) => same(v.name, from)).map((v) => v.id);
  if (ids.length) check(await db.from("voices").update({ name: to }).in("id", ids).eq("user_id", userId));
}

/** Erases how a person sounds. Their name stays on the conversations it is on. */
export async function forgetPerson(userId: string, name: string): Promise<void> {
  const db = adminDb();
  const [v, r] = await Promise.all([
    db.from("voices").select("id, name, source_recording_id, speaker").eq("user_id", userId),
    db.from("recordings").select("id, speaker_names").eq("user_id", userId).not("speaker_names", "is", null),
  ]);
  check(v); check(r);
  const names = new Map(((r.data ?? []) as { id: string; speaker_names: unknown }[]).map((x) => [x.id, readNames(x.speaker_names)]));
  const ids = ((v.data ?? []) as VoiceRow[]).filter((x) => same((x.source_recording_id ? names.get(x.source_recording_id)?.[x.speaker] : x.name) ?? "", name)).map((x) => x.id);
  if (ids.length) check(await db.from("voices").delete().in("id", ids).eq("user_id", userId));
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

/** Listening again after this long, if the last try did not finish, and three tries at most. */
const RETRY_MS = 10 * 60_000;
export const MAX_TRIES = 3;
export type Unheard = { id: string; user_id: string; storage_path: string | null; merged_from: unknown; voices_tries: number };

/** Conversations with a transcript and audio whose voices have not been listened to yet, newest first. */
export async function unheard(userId: string): Promise<Unheard[]> {
  const { data, error } = await adminDb().from("recordings").select("id, user_id, storage_path, merged_from, voices_tries, voices_at")
    .eq("user_id", userId).eq("voices_done", false).eq("is_test", false).is("deleted_at", null).in("status", ["transcribed", "extracting", "ready"])
    .order("started_at", { ascending: false }).limit(200);
  // An older database has nothing to listen for.
  if (error) return [];
  return ((data ?? []) as (Unheard & { voices_at: string | null })[])
    .filter((r) => (r.storage_path || r.merged_from) && r.voices_tries < MAX_TRIES && (!r.voices_at || Date.now() - Date.parse(r.voices_at) > RETRY_MS));
}

/**
 * Starts listening if there is anything to listen to. Never in the way: a failure is noted in the log, and the
 * next time the app opens it is tried again.
 */
export async function askToListen(userId: string, req?: Request): Promise<void> {
  try {
    if (!(await unheard(userId)).length) return;
    const res = await fetch(`${appUrl(req)}/api/voices/listen`, { method: "POST", headers: { "x-listen-pass": listenPass() }, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) console.warn("voices: listening did not start", res.status);
  } catch (e) {
    console.warn("voices: listening did not start", e instanceof Error ? e.message : String(e));
  }
}
