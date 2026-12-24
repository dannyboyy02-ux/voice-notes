import "server-only";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { SpeakerNames } from "../speakers";
import { MIN_SAMPLE_MS, pickClips, sampleLength, type Clip, type TimedLine } from "../voices";
import { adminDb, AUDIO_BUCKET } from "./db";
import { jobIdOf, MODEL, pyannote, signed, voicesEnabled, waitFor, type Job } from "./voices";

// Kept apart from voices.ts so only /api/voices carries the ffmpeg binary; the worker routes stay small.

/** Cuts the chosen stretches out of a recording and joins them into one short, mono, 16 kHz WAV file. */
export async function cutSample(audio: Buffer, clips: Clip[]): Promise<Buffer> {
  const { path: ffmpeg } = (await import("@ffmpeg-installer/ffmpeg")) as { path: string };
  const dir = await mkdtemp(join(tmpdir(), "voice-"));
  try {
    const input = join(dir, "in");
    const output = join(dir, "out.wav");
    await writeFile(input, audio);
    const parts = clips.map((c, i) => `[0:a]atrim=start=${(c.start_ms / 1000).toFixed(3)}:end=${(c.end_ms / 1000).toFixed(3)},asetpts=PTS-STARTPTS[a${i}]`);
    const filter = `${parts.join(";")};${clips.map((_, i) => `[a${i}]`).join("")}concat=n=${clips.length}:v=0:a=1[out]`;
    await promisify(execFile)(ffmpeg, ["-hide_banner", "-loglevel", "error", "-i", input, "-filter_complex", filter, "-map", "[out]", "-ac", "1", "-ar", "16000", "-y", output], { timeout: 60_000 });
    return await readFile(output);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Remembers the voices of speakers the owner has just named in a recording. A name already remembered is
 * left as it is; a speaker with too little clean speech is skipped. Returns the names remembered.
 */
export async function rememberVoices(userId: string, recordingId: string, names: SpeakerNames): Promise<string[]> {
  if (!voicesEnabled() || !Object.keys(names).length) return [];
  const db = adminDb();
  const [{ data: rec }, { data: lines }, { data: known }] = await Promise.all([
    db.from("recordings").select("id, storage_path").eq("id", recordingId).eq("user_id", userId).maybeSingle(),
    db.from("utterances").select("speaker, start_ms, end_ms").eq("recording_id", recordingId).eq("user_id", userId).order("idx"),
    db.from("voices").select("name").eq("user_id", userId),
  ]);
  const path = (rec as { storage_path: string | null } | null)?.storage_path;
  // A merged conversation keeps its audio with its originals; voices are learned from plain recordings.
  if (!path || !path.startsWith(`${userId}/`)) return [];
  const have = new Set(((known ?? []) as { name: string }[]).map((k) => k.name.toLowerCase()));
  const todo = Object.entries(names).filter(([, name]) => !have.has(name.toLowerCase()));
  if (!todo.length) return [];

  const download = await fetch(await signed(path), { signal: AbortSignal.timeout(60_000) });
  if (!download.ok) throw new Error(`Could not download the audio (${download.status})`);
  const audio = Buffer.from(await download.arrayBuffer());

  const remembered: string[] = [];
  for (const [label, name] of todo) {
    const clips = pickClips((lines ?? []) as TimedLine[], label);
    if (sampleLength(clips) < MIN_SAMPLE_MS) continue;
    const sample = await cutSample(audio, clips);
    const samplePath = `${userId}/voices/${crypto.randomUUID()}.wav`;
    const up = await db.storage.from(AUDIO_BUCKET).upload(samplePath, sample, { contentType: "audio/wav" });
    if (up.error) throw new Error(`Could not store the voice sample: ${up.error.message}`);
    try {
      const job = await pyannote<Job<never>>("voiceprint", { url: await signed(samplePath), model: MODEL });
      const out = await waitFor<{ voiceprint: string }>(jobIdOf(job));
      const { error } = await db.from("voices").insert({ user_id: userId, name, voiceprint: out.voiceprint, source_recording_id: recordingId });
      if (!error) remembered.push(name);
    } finally {
      // The sample is needed only for the moment pyannoteAI reads it.
      await db.storage.from(AUDIO_BUCKET).remove([samplePath]);
    }
  }
  return remembered;
}
