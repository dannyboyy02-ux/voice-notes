import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { likeness } from "../voices";
import { fakeDb, type FakeDb } from "./fake-db.testutil";

let db: FakeDb;
vi.mock("./db", () => ({ adminDb: () => db.client, AUDIO_BUCKET: "audio" }));
const { askToListen, decline, forgetPerson, listenPass, nameVoices, passIsGood, renamePerson, unheard, who } = await import("./voices");
const { cut, listenTo, listenToAll } = await import("./voice-listen");
const { bands, packPrint, printOf } = await import("./voice-print");
const ffmpeg = (await import("@ffmpeg-installer/ffmpeg")).path;

const ME = "11111111-1111-4111-8111-111111111111";
const SAMPLE = readFileSync("public/selftest-sample.mp3");
const at = (degrees: number) => packPrint(Float32Array.from([Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)]));
const rec = (id: string, more: Record<string, unknown> = {}) => ({
  id, user_id: ME, title: `About ${id}`, started_at: `2026-12-0${id.slice(1)}T10:00:00Z`, status: "ready", is_test: false, deleted_at: null, merged_into: null, merged_from: null,
  storage_path: `${ME}/${id}.m4a`, speaker_names: null, voices_done: false, voices_tries: 0, voices_at: null, ...more,
});
const row = (id: string, recording: string | null, speaker: string, degrees: number, more: Record<string, unknown> = {}) => ({
  id, user_id: ME, name: null, source_recording_id: recording, speaker, voiceprint: at(degrees), ms: 20_000, sure: true, declined: [],
  clip: recording ? { recording_id: recording, from_ms: 1000, to_ms: 5000, text: `${id} speaking` } : null, ...more,
});
const names = (id: string) => db.tables.recordings.find((r) => r.id === id)!.speaker_names;

beforeEach(() => { vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-key"); vi.stubEnv("APP_URL", "https://app.test"); vi.spyOn(console, "log").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("listening", () => {
  it("cuts stretches of exactly the length asked for, from the formats phones record", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vn-fmt-"));
    for (const [name, args] of [["a.m4a", ["-c:a", "aac"]], ["a.webm", ["-c:a", "libopus"]], ["a.mp3", ["-c:a", "copy"]]] as const) {
      const out = join(dir, name);
      execFileSync(ffmpeg, ["-loglevel", "error", "-i", "public/selftest-sample.mp3", ...args, "-y", out]);
      const [a, b] = await cut(readFileSync(out), [{ start_ms: 4000, end_ms: 6000 }, { start_ms: 500, end_ms: 2000 }]);
      expect([a.length, b.length]).toEqual([32_000, 24_000]);
      expect(a.some((n) => Math.abs(n) > 500)).toBe(true);
    }
  }, 30_000);

  it("hears the same person in two different stretches, whatever their loudness", async () => {
    const [a, b] = await cut(SAMPLE, [{ start_ms: 500, end_ms: 4500 }, { start_ms: 5000, end_ms: 9000 }]);
    const [x, y, quiet] = [await printOf(a), await printOf(b), await printOf(a.map((n) => n / 4))];
    expect(x).toHaveLength(512);
    expect(likeness(x, x)).toBeCloseTo(1, 5);
    expect(likeness(x, y)).toBeGreaterThan(0.6);
    expect(likeness(x, quiet)).toBeGreaterThan(0.98);
  }, 30_000);

  it("measures loudness 100 times a second in 80 bands, each around its own average", () => {
    const tone = Int16Array.from({ length: 16_000 }, (_, i) => 8000 * Math.sin((2 * Math.PI * 1000 * i) / 16_000) * (i < 8000 ? 1 : 0.1));
    const out = bands(tone);
    expect(out.length).toBe(98 * 80);
    let sum = 0;
    for (let f = 0; f < 98; f++) sum += out[f * 80 + 30];
    expect(Math.abs(sum / 98)).toBeLessThan(1e-4);
  });

  it("keeps each speaker heard enough of, and does not listen to a conversation twice", async () => {
    db = fakeDb({
      recordings: [rec("r1")], voices: [],
      utterances: [
        { recording_id: "r1", speaker: "A", start_ms: 0, end_ms: 5000, text: "Good morning" }, { recording_id: "r1", speaker: "A", start_ms: 5100, end_ms: 10_000, text: "and welcome" },
        { recording_id: "r1", speaker: "B", start_ms: 10_100, end_ms: 11_000, text: "Hi" },
      ],
    }, {}, { [`${ME}/r1.m4a`]: SAMPLE });
    expect(await listenToAll(ME)).toBe(false);
    expect(db.tables.voices).toHaveLength(1);
    expect(db.tables.voices[0]).toMatchObject({ source_recording_id: "r1", speaker: "A", clip: { recording_id: "r1" } });
    expect(db.tables.voices[0].name).toBeUndefined();
    expect(db.tables.recordings[0]).toMatchObject({ voices_done: true, voices_tries: 1, speaker_names: null });
    db.calls.length = 0;
    await listenToAll(ME);
    expect(db.calls).toEqual([]);
  }, 30_000);

  it("listens to a merged conversation in the recordings it was made from, and skips one whose audio is gone", async () => {
    const piece = (recording_id: string, offset_ms: number) => ({ recording_id, title: null, started_at: "2026-12-01T10:00:00Z", offset_ms, from_ms: 0, to_ms: 11_000, seam: { kind: "first" } });
    db = fakeDb({
      recordings: [rec("r1", { deleted_at: "x", merged_into: "r3" }), rec("r2", { deleted_at: "x", merged_into: "r3", storage_path: null }), rec("r3", { storage_path: null, merged_from: [piece("r2", 0), piece("r1", 60_000)] })],
      voices: [],
      utterances: [
        { recording_id: "r3", speaker: "A", start_ms: 0, end_ms: 9000, text: "gone", segment: 0 },
        { recording_id: "r3", speaker: "B", start_ms: 60_000, end_ms: 70_000, text: "Still here", segment: 1 },
      ],
    }, {}, { [`${ME}/r1.m4a`]: SAMPLE });
    expect(await listenTo(db.tables.recordings[2] as never)).toBe(1);
    expect(db.tables.voices[0]).toMatchObject({ source_recording_id: "r3", speaker: "B", clip: { recording_id: "r1", from_ms: 250, text: "Still here" } });
  }, 30_000);

  it("tries again later when it fails, three times at most, and never touches the transcript", async () => {
    db = fakeDb({ recordings: [rec("r1")], voices: [], utterances: [{ recording_id: "r1", speaker: "A", start_ms: 0, end_ms: 9000, text: "Hello" }] });
    expect(await listenToAll(ME)).toBe(false);
    const r = db.tables.recordings[0];
    expect(r).toMatchObject({ voices_done: false, voices_tries: 1, status: "ready" });
    expect(await unheard(ME)).toEqual([]);
    r.voices_at = new Date(Date.now() - 11 * 60_000).toISOString();
    expect(await unheard(ME)).toHaveLength(1);
    r.voices_tries = 3;
    expect(await unheard(ME)).toEqual([]);
  });

  it("is started only by this server, and only when there is something to listen to", async () => {
    const pass = listenPass();
    expect(passIsGood(pass)).toBe(true);
    expect(passIsGood(pass, Date.now() + 61_000)).toBe(false);
    expect(passIsGood(pass.replace(/.$/, (c) => (c === "0" ? "1" : "0")))).toBe(false);
    for (const bad of [null, "", "x", `${Date.now() + 9e9}.${"0".repeat(64)}`]) expect(passIsGood(bad)).toBe(false);
    const fetched = vi.fn(async () => new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetched);
    db = fakeDb({ recordings: [rec("r1", { voices_done: true }), rec("r2", { is_test: true }), rec("r3", { deleted_at: "x" }), rec("r4", { status: "transcribing" }), rec("r5", { storage_path: null })] });
    await askToListen(ME);
    expect(fetched).not.toHaveBeenCalled();
    db.tables.recordings.push(rec("r6"));
    await askToListen(ME);
    expect(fetched).toHaveBeenCalledWith("https://app.test/api/voices/listen", expect.objectContaining({ method: "POST" }));
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    await expect(askToListen(ME)).resolves.toBeUndefined();
  });
});

describe("asking the owner", () => {
  beforeEach(() => {
    db = fakeDb({
      recordings: [rec("r1", { speaker_names: { A: "Sam" } }), rec("r2"), rec("r3"), rec("r4", { deleted_at: "x" })],
      voices: [row("v1", "r1", "A", 0), row("v2", "r2", "A", 10), row("v3", "r2", "B", 90), row("v4", "r3", "A", 95), row("v5", "r4", "A", 200)],
    });
  });

  it("asks about someone who sounds like a named person, and groups the others; Trash is left alone", async () => {
    const all = await who(ME);
    expect(all.asks.map((a) => [a.name, a.voices.map((v) => v.id)])).toEqual([[null, ["v4", "v3"]], ["Sam", ["v2"]]]);
    expect(all.asks[1].voices[0]).toEqual({ id: "v2", recordingId: "r2", speaker: "A", title: "About r2", startedAt: "2026-12-02T10:00:00Z", clip: { url: `https://signed.test/${ME}/r2.m4a`, from_ms: 1000, to_ms: 5000 }, quote: "v2 speaking" });
    expect(all.people).toEqual([{ name: "Sam", conversations: 1 }]);
    // On a conversation, only the people recognized in it.
    const one = await who(ME, "r2");
    expect(one).toMatchObject({ asks: [{ name: "Sam", voices: [{ id: "v2" }] }], people: [] });
    expect((await who(ME, "r3")).asks).toEqual([]);
  });

  it("names the voices on their conversations, keeps other names, and leaves out the ones that are someone else", async () => {
    db.tables.recordings[1].speaker_names = { C: "Lee" };
    await nameVoices(ME, "  Ana ", ["v3", "v4"], ["v4"]);
    expect(names("r2")).toEqual({ C: "Lee", B: "Ana" });
    expect(names("r3")).toBeNull();
    expect(db.tables.voices.find((v) => v.id === "v4")!.declined).toEqual(["ana"]);
    // Now Ana is known by voice, and the one left out is not asked about as Ana.
    expect((await who(ME)).asks.map((a) => [a.name, a.voices.map((v) => v.id)])).toContainEqual([null, ["v4"]]);
  });

  it("does not ask again after a no, or at all after Don't Ask Again", async () => {
    await decline(ME, ["v2"], "Sam");
    expect((await who(ME, "r2")).asks).toEqual([]);
    await decline(ME, ["v2", "v3", "v4"], null);
    expect((await who(ME)).asks).toEqual([]);
  });

  it("follows a name the owner gives, changes or clears on the conversation itself", async () => {
    db.tables.recordings[1].speaker_names = { B: "Ana" };
    expect((await who(ME, "r3")).asks).toMatchObject([{ name: "Ana" }]);
    db.tables.recordings[1].speaker_names = {};
    expect((await who(ME, "r3")).asks).toEqual([]);
  });

  it("renames someone everywhere, and forgets a voice without touching the conversations", async () => {
    db.tables.voices.push(row("v6", null, "A", 5, { name: "sam" }));
    await renamePerson(ME, "Sam", "Samir");
    expect(names("r1")).toEqual({ A: "Samir" });
    expect((await who(ME)).people).toEqual([{ name: "Samir", conversations: 1 }]);
    await forgetPerson(ME, "samir");
    expect(names("r1")).toEqual({ A: "Samir" });
    expect(db.tables.voices.map((v) => v.id)).toEqual(["v2", "v3", "v4", "v5"]);
    expect((await who(ME)).people).toEqual([]);
  });

  it("does not take someone else's voices, and lets a merged conversation speak for its originals", async () => {
    db.tables.voices.push({ ...row("v7", "r2", "C", 0), user_id: "someone-else" });
    await decline(ME, ["v7"], null);
    expect(db.tables.voices.at(-1)!.declined).toEqual([]);
    Object.assign(db.tables.recordings[0], { merged_into: "r3", deleted_at: "x" });
    expect((await who(ME)).people).toEqual([]);
  });

  it("has nothing to say, and no failure, on a database from before voices", async () => {
    const from = db.client.from;
    db.client.from = ((t: string) => (t === "voices" ? { select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: null, error: { code: "42703", message: "column does not exist" } }) }) }) }) } : from(t))) as never;
    expect(await who(ME)).toEqual({ asks: [], people: [] });
  });
});
