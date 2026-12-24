import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { likeness } from "../voices";
import { fakeDb, type FakeDb } from "./fake-db.testutil";

let db: FakeDb;
vi.mock("./db", () => ({ adminDb: () => db.client, AUDIO_BUCKET: "audio" }));
const { askToListen, listenPass, passIsGood, toCompare } = await import("./voices");
const { compareAll, cut } = await import("./voice-listen");
const { bands, printOf } = await import("./voice-print");
const ffmpeg = (await import("@ffmpeg-installer/ffmpeg")).path;

const ME = "11111111-1111-4111-8111-111111111111";
const SAMPLE = readFileSync("public/selftest-sample.mp3");
const rec = (id: string, more: Record<string, unknown> = {}) => ({
  id, user_id: ME, status: "ready", is_test: false, deleted_at: null, merged_from: null, speakers: 1, storage_path: `${ME}/${id}.m4a`,
  speaker_names: null, declined_names: null, voices_checked: null, voices_tries: 0, voices_at: null, ...more,
});
const said = (recording_id: string, speaker: string, start: number, end: number, more: Record<string, unknown> = {}) => ({ recording_id, speaker, start_ms: start, end_ms: end, text: `${speaker} in ${recording_id}`, ...more });
/** Long enough to know someone by. */
const talk = (id: string, speaker = "A", from = 0, more = {}) => [said(id, speaker, from, from + 16_000, more)];
const row = (id: string) => db.tables.recordings.find((r) => r.id === id)!;
const due = async () => (await toCompare(ME)).due.map((r) => r.id);
/** The sample is 9 seconds long, so it is played twice. */
const sound = (...ids: string[]) => Object.fromEntries(ids.map((id) => [`${ME}/${id}.m4a`, Buffer.concat([SAMPLE, SAMPLE])]));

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

  it("asks about someone who sounds like a person named elsewhere, and saves nothing about the voice", async () => {
    db = fakeDb({ recordings: [rec("r2", { speakers: 2 }), rec("r1", { speaker_names: { A: "Sam" } })], utterances: [...talk("r1"), ...talk("r2", "B"), said("r2", "C", 16_100, 17_000)] }, {}, sound("r1", "r2"));
    const before = Object.keys(row("r2"));
    expect(await due()).toEqual(["r2"]);
    expect(await compareAll(ME)).toBe(false);
    expect(row("r2").heard_names).toEqual({ B: { name: "Sam", at_ms: expect.any(Number), quote: "B in r2" } });
    expect(row("r2")).toMatchObject({ voices_checked: ["sam"], voices_tries: 0, voices_at: null, speaker_names: null });
    // Everything written, in full: a name, a place, and what was compared. No table, column or log holds more.
    expect(Object.keys(row("r2")).filter((k) => !before.includes(k))).toEqual(["heard_names"]);
    expect(Object.keys(db.tables).sort()).toEqual(["recordings", "utterances"]);
    expect(db.calls.filter((c) => !/^(download|update recordings)/.test(c))).toEqual([]);
    expect(Math.max(...db.calls.map((c) => c.length))).toBeLessThan(200);
    expect(JSON.stringify(vi.mocked(console.log).mock.calls)).not.toMatch(/Sam|0\.\d{3}/);
    // Done: the audio is not listened to again.
    db.calls.length = 0;
    await compareAll(ME);
    expect(db.calls).toEqual([]);
  }, 30_000);

  it("respects a no, and compares again when someone new is named", async () => {
    db = fakeDb({ recordings: [rec("r2", { declined_names: { A: ["sam"] } }), rec("r1", { speaker_names: { A: "Sam" } }), rec("r3")], utterances: [...talk("r1"), ...talk("r2"), ...talk("r3")] }, {}, sound("r1", "r2", "r3"));
    await compareAll(ME);
    expect(row("r2").heard_names).toEqual({});
    expect(row("r3").heard_names).toMatchObject({ A: { name: "Sam" } });
    row("r3").speaker_names = { A: "Lee" };
    expect(await due()).toEqual(["r2"]);
    await compareAll(ME);
    expect(row("r2")).toMatchObject({ heard_names: { A: { name: "Lee" } }, voices_checked: ["sam", "lee"] });
  }, 30_000);

  it("listens to a merged conversation in the recordings it was made from, and skips one whose audio is gone", async () => {
    const piece = (recording_id: string, offset_ms: number) => ({ recording_id, title: null, started_at: "2026-12-01T10:00:00Z", offset_ms, from_ms: 0, to_ms: 17_000, seam: { kind: "first" } });
    db = fakeDb({
      recordings: [rec("r1", { deleted_at: "x" }), rec("r2", { deleted_at: "x", storage_path: null }), rec("r3", { storage_path: null, speakers: 2, merged_from: [piece("r2", 0), piece("r1", 60_000)] }), rec("r4", { speaker_names: { A: "Sam" } })],
      utterances: [...talk("r3", "A", 0, { segment: 0 }), ...talk("r3", "B", 60_000, { segment: 1 }), ...talk("r4")],
    }, {}, sound("r1", "r4"));
    expect(await due()).toEqual(["r3"]);
    await compareAll(ME);
    const heard = row("r3").heard_names as Record<string, { at_ms: number }>;
    expect(heard).toEqual({ B: { name: "Sam", at_ms: expect.any(Number), quote: "B in r3" } });
    expect(heard.B.at_ms).toBeGreaterThanOrEqual(60_000); // where it is in the merged conversation
  }, 30_000);

  it("tries again later when it fails, three times at most, and never touches the transcript", async () => {
    db = fakeDb({ recordings: [rec("r2"), rec("r1", { speaker_names: { A: "Sam" } })], utterances: [...talk("r1"), ...talk("r2")] }, {}, sound("r1"));
    expect(await compareAll(ME)).toBe(false);
    expect(row("r2")).toMatchObject({ voices_checked: null, voices_tries: 1, status: "ready" });
    expect(await due()).toEqual([]);
    row("r2").voices_at = new Date(Date.now() - 11 * 60_000).toISOString();
    expect(await due()).toEqual(["r2"]);
    row("r2").voices_tries = 3;
    expect(await due()).toEqual([]);
  }, 30_000);

  it("has nothing to do when nobody is named elsewhere, everyone has a name, or there is no audio", async () => {
    const sam = rec("r1", { speaker_names: { A: "Sam" } });
    for (const other of [rec("r2", { speaker_names: { A: "Lee" } }), rec("r2", { is_test: true }), rec("r2", { deleted_at: "x" }), rec("r2", { status: "transcribing" }), rec("r2", { storage_path: null }), rec("r2", { voices_checked: ["sam"] })]) {
      db = fakeDb({ recordings: [sam, other] });
      expect(await due()).toEqual([]);
    }
    db = fakeDb({ recordings: [rec("r2"), rec("r1", { speakers: 2, speaker_names: { A: "Sam" } }), rec("r3", { speaker_names: { A: "Pat" }, user_id: "someone-else" })] });
    expect(await due()).toEqual(["r2"]); // Sam is heard only in r1 itself, so r1 has nobody to be compared with
    db = fakeDb({ recordings: [rec("r1"), rec("r2")] });
    expect(await due()).toEqual([]);
  });

  it("is started only by this server, and only when there is something to listen to", async () => {
    const pass = listenPass();
    expect(passIsGood(pass)).toBe(true);
    expect(passIsGood(pass, Date.now() + 61_000)).toBe(false);
    expect(passIsGood(pass.replace(/.$/, (c) => (c === "0" ? "1" : "0")))).toBe(false);
    for (const bad of [null, "", "x", `${Date.now() + 9e9}.${"0".repeat(64)}`]) expect(passIsGood(bad)).toBe(false);
    const fetched = vi.fn(async () => new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetched);
    db = fakeDb({ recordings: [rec("r1", { speaker_names: { A: "Sam" } })] });
    await askToListen(ME);
    expect(fetched).not.toHaveBeenCalled();
    db.tables.recordings.push(rec("r6"));
    await askToListen(ME);
    expect(fetched).toHaveBeenCalledWith("https://app.test/api/voices/listen", expect.objectContaining({ method: "POST" }));
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    await expect(askToListen(ME)).resolves.toBeUndefined();
  });
});
