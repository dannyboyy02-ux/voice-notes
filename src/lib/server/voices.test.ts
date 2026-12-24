import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, type FakeDb } from "./fake-db.testutil";

let db: FakeDb;
vi.mock("./db", () => ({ adminDb: () => db.client, AUDIO_BUCKET: "audio" }));
const { checkRecognition, startRecognition } = await import("./voices");
const { cutSample, rememberVoices } = await import("./voice-samples");
const ffmpeg = (await import("@ffmpeg-installer/ffmpeg")).path;

const OWNER = "11111111-1111-4111-8111-111111111111";
const SAMPLE = readFileSync("public/selftest-sample.mp3");
/** Seconds of audio in a WAV file: the packaged ffmpeg writes 16 kHz, mono, 16-bit. */
const wavSeconds = (wav: Buffer) => (wav.length - 44) / (16000 * 2);

describe("cutting a voice sample", () => {
  it("joins the chosen stretches of an mp3 into one short mono WAV", async () => {
    const wav = await cutSample(SAMPLE, [{ start_ms: 500, end_ms: 2500 }, { start_ms: 4000, end_ms: 6000 }]);
    expect(wav.subarray(0, 4).toString()).toBe("RIFF");
    expect(wavSeconds(wav)).toBeCloseTo(4, 0);
  });
  it("reads the formats phones record: AAC in MP4 (iPhone) and Opus in WebM (Chrome)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vn-fmt-"));
    for (const [name, args] of [["a.m4a", ["-c:a", "aac"]], ["a.webm", ["-c:a", "libopus"]]] as const) {
      const out = join(dir, name);
      execFileSync(ffmpeg, ["-loglevel", "error", "-i", "public/selftest-sample.mp3", ...args, "-y", out]);
      const wav = await cutSample(readFileSync(out), [{ start_ms: 1000, end_ms: 4000 }]);
      expect(wavSeconds(wav)).toBeCloseTo(3, 0);
    }
  }, 30_000);
});

describe("remembering and recognising voices", () => {
  const fetches: { url: string; body: unknown }[] = [];
  beforeEach(() => {
    vi.stubEnv("PYANNOTE_API_KEY", "test-key");
    fetches.length = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      fetches.push({ url, body });
      if (url.startsWith("https://signed.test/")) return new Response(SAMPLE);
      if (url.endsWith("/v1/voiceprint")) return Response.json({ jobId: "vp-1", status: "pending" });
      if (url.endsWith("/v1/jobs/vp-1")) return Response.json({ jobId: "vp-1", status: "succeeded", output: { voiceprint: "VOICEPRINT-SAM" } });
      if (url.endsWith("/v1/identify")) return Response.json({ jobId: "id-1", status: "pending" });
      if (url.endsWith("/v1/jobs/id-1")) return Response.json({ jobId: "id-1", status: "succeeded", output: { identification: [
        { start: 0, end: 4, match: "voice-sam", speaker: "SPEAKER_00" }, { start: 4.5, end: 8, match: null, speaker: "SPEAKER_01" },
      ] } });
      return new Response("not found", { status: 404 });
    }));
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it("remembers a named speaker's voice from a clean sample, and the sample is removed afterwards", async () => {
    db = fakeDb({
      recordings: [{ id: "r1", user_id: OWNER, storage_path: `${OWNER}/r1.mp3` }],
      utterances: [
        { recording_id: "r1", user_id: OWNER, speaker: "A", start_ms: 0, end_ms: 4500 },
        { recording_id: "r1", user_id: OWNER, speaker: "B", start_ms: 4600, end_ms: 9000 },
        { recording_id: "r1", user_id: OWNER, speaker: "A", start_ms: 9100, end_ms: 9500 },
      ],
      voices: [],
    });
    // B spoke for under 6 seconds of clean speech: not enough for a reliable voiceprint, so only A is remembered.
    const done = await rememberVoices(OWNER, "r1", { A: "Sam", B: "Priya" });
    expect(done).toEqual([]);
    db.tables.utterances.push({ recording_id: "r1", user_id: OWNER, speaker: "A", start_ms: 10_000, end_ms: 18_000 });
    expect(await rememberVoices(OWNER, "r1", { A: "Sam" })).toEqual(["Sam"]);
    expect(db.tables.voices).toMatchObject([{ user_id: OWNER, name: "Sam", voiceprint: "VOICEPRINT-SAM", source_recording_id: "r1" }]);
    expect(fetches.find((f) => f.url.endsWith("/v1/voiceprint"))!.body).toMatchObject({ model: "precision-2" });
    const uploaded = db.calls.filter((c) => c.startsWith("upload ")).map((c) => c.slice(7));
    expect(uploaded).toHaveLength(1);
    expect(db.removed).toEqual(uploaded);
    // A name already remembered is not sent again.
    fetches.length = 0;
    expect(await rememberVoices(OWNER, "r1", { A: "sam" })).toEqual([]);
    expect(fetches).toHaveLength(0);
  }, 30_000);

  it("sends a new recording with the remembered voices, then names the speaker it recognised", async () => {
    db = fakeDb({
      recordings: [{ id: "r2", user_id: OWNER, storage_path: `${OWNER}/r2.m4a`, speaker_names: null, voice_job: null }],
      utterances: [
        { recording_id: "r2", speaker: "A", start_ms: 0, end_ms: 4000 },
        { recording_id: "r2", speaker: "B", start_ms: 4500, end_ms: 8000 },
      ],
      voices: [{ id: "voice-sam", user_id: OWNER, name: "Sam", voiceprint: "VOICEPRINT-SAM" }],
    });
    expect(await startRecognition(db.tables.recordings[0] as never)).toBe(true);
    expect(fetches.find((f) => f.url.endsWith("/v1/identify"))!.body).toMatchObject({
      voiceprints: [{ label: "voice-sam", voiceprint: "VOICEPRINT-SAM" }], matching: { threshold: 60, exclusive: true },
    });
    expect(db.tables.recordings[0].voice_job).toBe("id-1");
    expect(await checkRecognition(db.tables.recordings[0] as never)).toBe("recognised 1 speaker");
    expect(db.tables.recordings[0]).toMatchObject({ speaker_names: { A: "Sam" }, voice_job: null });
  });

  it("does nothing without a pyannoteAI key, and never replaces a name the owner gave", async () => {
    vi.stubEnv("PYANNOTE_API_KEY", "");
    db = fakeDb({ recordings: [{ id: "r3", user_id: OWNER, storage_path: `${OWNER}/r3.m4a` }], voices: [{ id: "v", user_id: OWNER, name: "Sam", voiceprint: "x" }] });
    expect(await startRecognition(db.tables.recordings[0] as never)).toBe(false);
    vi.stubEnv("PYANNOTE_API_KEY", "test-key");
    db.tables.recordings[0].speaker_names = { A: "Dan" };
    expect(await startRecognition(db.tables.recordings[0] as never)).toBe(false);
    expect(fetches).toHaveLength(0);
  });
});
