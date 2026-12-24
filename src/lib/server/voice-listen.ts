import "server-only";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { readPieces } from "../merge";
import { sourcesFor } from "../playback";
import { listen, pickClips, type Clip, type Print, type TimedLine } from "../voices";
import { adminDb, AUDIO_BUCKET } from "./db";
import { packPrint, printOf, RATE } from "./voice-print";
import { unheard, type StoredClip, type Unheard } from "./voices";

// Only /api/voices/listen imports this file: it brings ffmpeg and the voice model with it (next.config.ts).

/** Cuts stretches out of a recording, each as 16 kHz mono sound. Jumps to each one, so an hour takes about a second. */
export async function cut(audio: Buffer, clips: Clip[]): Promise<Int16Array[]> {
  const { path: ffmpeg } = (await import("@ffmpeg-installer/ffmpeg")) as { path: string };
  const dir = await mkdtemp(join(tmpdir(), "voice-"));
  try {
    const input = join(dir, "in");
    await writeFile(input, audio);
    const sizes = clips.map((c) => Math.round(((c.end_ms - c.start_ms) * RATE) / 1000));
    const inputs = clips.flatMap((c) => ["-ss", (c.start_ms / 1000).toFixed(3), "-t", ((c.end_ms - c.start_ms) / 1000).toFixed(3), "-i", input]);
    // Each is made exactly as long as asked for, so where one ends and the next begins is known.
    const parts = clips.map((_, i) => `[${i}:a:0]aresample=${RATE},aformat=sample_fmts=s16:channel_layouts=mono,apad,atrim=end_sample=${sizes[i]}[a${i}]`);
    const filter = `${parts.join(";")};${clips.map((_, i) => `[a${i}]`).join("")}concat=n=${clips.length}:v=0:a=1[out]`;
    const { stdout } = await promisify(execFile)(ffmpeg, ["-hide_banner", "-loglevel", "error", ...inputs, "-filter_complex", filter, "-map", "[out]", "-f", "s16le", "pipe:1"],
      { timeout: 90_000, encoding: "buffer", maxBuffer: 256 * 1024 * 1024 });
    const sound = new Int16Array(stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + (stdout.byteLength & ~1)));
    let at = 0;
    return sizes.map((n) => sound.slice(at, (at += n)));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

type Line = TimedLine & { text: string; segment?: number };

/** Listens to one conversation and keeps how each of its speakers sounds. Returns how many. */
export async function listenTo(rec: Unheard): Promise<number> {
  const db = adminDb();
  const pieces = readPieces(rec.merged_from);
  // A merged conversation's sound is in the recordings it was made from.
  const sources = sourcesFor({ id: rec.id, duration_ms: null }, pieces);
  const [said, files] = await Promise.all([
    db.from("utterances").select("speaker, start_ms, end_ms, text, segment").eq("recording_id", rec.id).order("idx").limit(10_000),
    db.from("recordings").select("id, storage_path").eq("user_id", rec.user_id).in("id", sources.map((s) => s.recording_id)),
  ]);
  if (said.error ?? files.error) throw new Error((said.error ?? files.error)!.message);
  const paths = new Map(((files.data ?? []) as { id: string; storage_path: string | null }[])
    .filter((f) => f.storage_path?.startsWith(`${rec.user_id}/`) && !f.storage_path.includes("..")).map((f) => [f.id, f.storage_path!]));
  const all = (said.data ?? []) as Line[];
  const sourceOf = (l: Line) => (pieces ? l.segment ?? 0 : 0);

  type Job = { speaker: string; source: number; clip: Clip; text: string; print?: Print };
  const jobs: Job[] = [];
  for (const speaker of new Set(all.map((l) => l.speaker))) {
    // Other people's lines stay in whether or not their sound is left, so talking at once is still noticed.
    const usable = all.filter((l) => l.speaker !== speaker || paths.has(sources[sourceOf(l)]?.recording_id));
    for (const clip of pickClips(usable, speaker)) {
      const line = usable.find((l) => l.speaker === speaker && l.start_ms <= clip.start_ms && l.end_ms >= clip.end_ms)!;
      const { offset_ms } = sources[sourceOf(line)];
      jobs.push({ speaker, source: sourceOf(line), clip: { start_ms: Math.max(0, clip.start_ms - offset_ms), end_ms: clip.end_ms - offset_ms }, text: line.text });
    }
  }
  for (const source of new Set(jobs.map((j) => j.source))) {
    const mine = jobs.filter((j) => j.source === source);
    const { data, error } = await db.storage.from(AUDIO_BUCKET).download(paths.get(sources[source].recording_id)!);
    if (error || !data) throw new Error(`Could not read the audio: ${error?.message ?? "no file"}`);
    const sounds = await cut(Buffer.from(await data.arrayBuffer()), mine.map((j) => j.clip));
    for (const [i, job] of mine.entries()) job.print = await printOf(sounds[i]);
  }

  const rows = [];
  for (const speaker of new Set(jobs.map((j) => j.speaker))) {
    const mine = jobs.filter((j) => j.speaker === speaker);
    const heard = listen(mine.map((j) => ({ print: j.print!, ms: j.clip.end_ms - j.clip.start_ms })));
    if (!heard) continue;
    const best = mine[heard.best];
    const clip: StoredClip = { recording_id: sources[best.source].recording_id, from_ms: Math.round(best.clip.start_ms), to_ms: Math.round(best.clip.end_ms), text: best.text.slice(0, 200) };
    rows.push({ user_id: rec.user_id, source_recording_id: rec.id, speaker, voiceprint: packPrint(heard.print), ms: Math.round(heard.ms), sure: heard.sure, clip });
  }
  // A second try replaces what the first one managed to keep.
  const cleared = await db.from("voices").delete().eq("source_recording_id", rec.id).eq("user_id", rec.user_id);
  if (cleared.error) throw new Error(cleared.error.message);
  if (rows.length) {
    const { error } = await db.from("voices").insert(rows);
    if (error) throw new Error(error.message);
  }
  const done = await db.from("recordings").update({ voices_done: true }).eq("id", rec.id);
  if (done.error) throw new Error(done.error.message);
  return rows.length;
}

/** Listens to one conversation after another until none is left or time is short. True when some are left. */
export async function listenToAll(userId: string, budgetMs = 180_000): Promise<boolean> {
  const started = Date.now();
  const tried = new Set<string>();
  for (;;) {
    const next = (await unheard(userId)).find((r) => !tried.has(r.id));
    if (!next) return false;
    if (Date.now() - started > budgetMs) return true;
    tried.add(next.id);
    // Taken by counting the try: of two workers here at once, only one finds the count unchanged.
    const { data } = await adminDb().from("recordings").update({ voices_tries: next.voices_tries + 1, voices_at: new Date().toISOString() })
      .eq("id", next.id).eq("voices_tries", next.voices_tries).select("id");
    if (!data?.length) continue;
    const from = Date.now();
    try {
      const heard = await listenTo(next);
      console.log("voices", JSON.stringify({ recording: next.id, heard, ms: Date.now() - from }));
    } catch (e) {
      console.warn("voices: could not listen", next.id, e instanceof Error ? e.message : String(e));
    }
  }
}
