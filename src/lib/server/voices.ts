import "server-only";
import { readNames, type SpeakerNames } from "../speakers";
import { assignVoices, type Identified, type TimedLine } from "../voices";
import { adminDb, AUDIO_BUCKET } from "./db";

/**
 * Voice recognition through pyannoteAI (https://docs.pyannote.ai). Optional: everything here does nothing
 * unless PYANNOTE_API_KEY is set in Vercel, and a failure never stops a recording from being processed.
 */
const API = "https://api.pyannote.ai/v1";
export const MODEL = "precision-2";
/** Matches below this confidence (0-100) leave the speaker unnamed rather than risk a wrong name. */
const MATCH_THRESHOLD = 60;
/** A recognition job not answered in this long is given up. */
const JOB_GIVE_UP_MS = 30 * 60_000;

export const voicesEnabled = () => Boolean(process.env.PYANNOTE_API_KEY?.trim());

export async function pyannote<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API}/${path}`, {
    method: body ? "POST" : "GET",
    headers: { authorization: `Bearer ${process.env.PYANNOTE_API_KEY?.trim()}`, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`pyannoteAI ${res.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text) as T;
}

export type Job<O> = { jobId?: string; id?: string; status: string; output?: O };
export const jobIdOf = (j: Job<unknown>) => j.jobId ?? j.id ?? "";

export async function signed(path: string): Promise<string> {
  const { data, error } = await adminDb().storage.from(AUDIO_BUCKET).createSignedUrl(path, 3600);
  if (error || !data) throw new Error(`Could not sign the audio: ${error?.message ?? "no link"}`);
  return data.signedUrl;
}

/** Waits for a short pyannoteAI job (a voiceprint takes seconds). */
export async function waitFor<O>(jobId: string, limitMs = 60_000): Promise<O> {
  const until = Date.now() + limitMs;
  while (Date.now() < until) {
    const job = await pyannote<Job<O>>(`jobs/${jobId}`);
    if (job.status === "succeeded" && job.output) return job.output;
    if (job.status === "failed" || job.status === "canceled") throw new Error(`pyannoteAI job ${job.status}`);
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error("pyannoteAI did not answer in time");
}

/** Sends a new recording to be matched against the voices remembered. Called once its transcript is saved. */
export async function startRecognition(rec: { id: string; user_id: string; storage_path: string | null; speaker_names?: unknown }): Promise<boolean> {
  if (!voicesEnabled() || !rec.storage_path?.startsWith(`${rec.user_id}/`) || Object.keys(readNames(rec.speaker_names)).length) return false;
  const db = adminDb();
  const { data: voices } = await db.from("voices").select("id, voiceprint").eq("user_id", rec.user_id).limit(50);
  if (!voices?.length) return false;
  const job = await pyannote<Job<never>>("identify", {
    url: await signed(rec.storage_path),
    model: MODEL,
    voiceprints: (voices as { id: string; voiceprint: string }[]).map((v) => ({ label: v.id, voiceprint: v.voiceprint })),
    matching: { threshold: MATCH_THRESHOLD, exclusive: true },
  });
  await db.from("recordings").update({ voice_job: jobIdOf(job), voice_job_at: new Date().toISOString() }).eq("id", rec.id);
  return true;
}

type IdentifyOutput = { identification?: { start: number; end: number; match?: string | null }[] };

/**
 * Checks a recognition job, and when it has answered, names the speakers it recognised (never overwriting a
 * name the owner gave meanwhile). Returns what happened, for the worker's log.
 */
export async function checkRecognition(rec: { id: string; user_id: string; voice_job: string; voice_job_at: string | null }): Promise<string> {
  const db = adminDb();
  const clear = () => db.from("recordings").update({ voice_job: null, voice_job_at: null }).eq("id", rec.id);
  const job = await pyannote<Job<IdentifyOutput>>(`jobs/${rec.voice_job}`);
  if (job.status === "failed" || job.status === "canceled") { await clear(); return `recognition ${job.status}`; }
  if (job.status !== "succeeded" || !job.output) {
    if (rec.voice_job_at && Date.now() - Date.parse(rec.voice_job_at) > JOB_GIVE_UP_MS) { await clear(); return "recognition given up"; }
    return "recognition waiting";
  }
  const [{ data: lines }, { data: voices }, { data: now }] = await Promise.all([
    db.from("utterances").select("speaker, start_ms, end_ms").eq("recording_id", rec.id).order("idx"),
    db.from("voices").select("id, name").eq("user_id", rec.user_id),
    db.from("recordings").select("speaker_names").eq("id", rec.id).maybeSingle(),
  ]);
  const segments: Identified[] = (job.output.identification ?? []).map((s) => ({ start: s.start, end: s.end, match: s.match ?? null }));
  const byVoice = assignVoices((lines ?? []) as TimedLine[], segments);
  const nameOf = new Map(((voices ?? []) as { id: string; name: string }[]).map((v) => [v.id, v.name]));
  const current = readNames((now as { speaker_names?: unknown } | null)?.speaker_names);
  const next: SpeakerNames = { ...current };
  let found = 0;
  for (const [label, voiceId] of Object.entries(byVoice)) {
    const name = nameOf.get(voiceId);
    if (name && !next[label] && !Object.values(next).includes(name)) { next[label] = name; found++; }
  }
  await db.from("recordings").update({ voice_job: null, voice_job_at: null, ...(found ? { speaker_names: next } : {}) }).eq("id", rec.id);
  return `recognised ${found} speaker${found === 1 ? "" : "s"}`;
}
