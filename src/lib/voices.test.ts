import { describe, expect, it } from "vitest";
import { asksOf, blend, likeness, listen, peopleOf, pickClips, together, type KnownVoice, type Print } from "./voices";

const line = (speaker: string, s: number, e: number) => ({ speaker, start_ms: s * 1000, end_ms: e * 1000 });
const seconds = (clips: { start_ms: number; end_ms: number }[]) => clips.reduce((n, c) => n + c.end_ms - c.start_ms, 0) / 1000;
/** A print at an angle: two of them are as alike as the cosine of the angle between them. */
const at = (degrees: number): Print => Float32Array.from([Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180), 0]);
const voice = (id: string, degrees: number, more: Partial<KnownVoice> = {}): KnownVoice => ({ id, name: null, print: at(degrees), ms: 20_000, sure: true, declined: [], ...more });

describe("choosing what to listen to", () => {
  it("takes a speaker's longest lines, trimmed and capped, about 30 seconds in all", () => {
    const lines = [line("A", 0, 30), ...Array.from({ length: 9 }, (_, i) => line("B", 40 + i * 10, 45 + i * 10)), line("B", 200, 201)];
    const clips = pickClips(lines, "B");
    expect(clips.every((c) => c.end_ms - c.start_ms <= 6000)).toBe(true);
    expect(seconds(clips)).toBeGreaterThan(27);
    expect(seconds(clips)).toBeLessThanOrEqual(30);
    expect(clips[0]).toEqual({ start_ms: 40_250, end_ms: 44_750 });
  });
  it("takes more than one clip from a long line only when there are not enough lines", () => {
    // One person talking on their own is often one single line.
    expect(seconds(pickClips([line("A", 0, 120)], "A"))).toBe(30);
    const clips = pickClips([line("A", 0, 120), ...[130, 140, 150, 160].map((s) => line("A", s, s + 7))], "A");
    expect(clips.map((c) => c.start_ms)).toEqual([250, 130_250, 140_250, 150_250, 160_250]);
  });
  it("skips lines where someone else is also talking, and speakers who barely spoke", () => {
    expect(pickClips([line("A", 0, 10), line("B", 5, 15), line("B", 20, 25)], "B").map((c) => c.start_ms)).toEqual([20_250]);
    expect(pickClips([line("A", 0, 1)], "A")).toEqual([]);
  });
});

describe("what a speaker sounds like", () => {
  const clip = (degrees: number, ms = 5000) => ({ print: at(degrees), ms });
  it("leaves out clips of someone else that were put under this speaker", () => {
    const heard = listen([clip(0), clip(8), clip(90), clip(4)])!;
    expect(heard.ms).toBe(15_000);
    expect(heard.sure).toBe(true);
    expect(likeness(heard.print, at(4))).toBeGreaterThan(0.999);
    expect([0, 1, 3]).toContain(heard.best);
  });
  it("says nothing when the clips do not agree or there is too little speech", () => {
    expect(listen([clip(0), clip(90), clip(180)])).toBeNull();
    expect(listen([clip(0, 5000)])).toBeNull();
    expect(listen([])).toBeNull();
  });
  it("does not learn a person from a short or doubtful sample", () => {
    expect(listen([clip(0, 7000)])).toMatchObject({ sure: false });
    expect(listen([clip(0), clip(1), clip(2), clip(90), clip(91), clip(180, 1000)])).toMatchObject({ sure: false });
  });
  it("weighs longer samples more", () => {
    expect(likeness(blend([{ print: at(0), ms: 30_000 }, { print: at(40), ms: 1000 }]), at(0))).toBeGreaterThan(0.999);
  });
});

describe("what to ask the owner", () => {
  it("asks whether a new voice is the person it is most like, and only when it is clearly alike", () => {
    const asks = asksOf([voice("sam", 0, { name: "Sam" }), voice("ana", 70, { name: "Ana" }), voice("x", 30), voice("y", 160)]);
    expect(asks).toEqual([{ name: "Sam", ids: ["x"] }, { name: null, ids: ["y"] }]);
  });
  it("puts unnamed voices that sound alike in one question", () => {
    expect(asksOf([voice("a", 0), voice("b", 10), voice("c", 120)])).toEqual([{ name: null, ids: ["a", "b"] }, { name: null, ids: ["c"] }]);
  });
  it("does not ask again about a name that was declined, or at all once told not to", () => {
    const sam = voice("sam", 0, { name: "Sam" });
    expect(asksOf([sam, voice("x", 5, { declined: ["sam"] })])).toEqual([{ name: null, ids: ["x"] }]);
    expect(asksOf([sam, voice("x", 5, { declined: ["*"] })])).toEqual([]);
  });
  it("knows one person by all the conversations they are named in, however the name is written", () => {
    const people = peopleOf([voice("1", 0, { name: "Sam" }), voice("2", 20, { name: "sam" }), voice("3", 90, { name: "Ana", sure: false })]);
    expect(people.map((p) => p.name)).toEqual(["Sam", "Ana"]);
    expect(likeness(people[0].print!, at(10))).toBeGreaterThan(0.999);
    // Too little of Ana to recognize them by.
    expect(people[1].print).toBeNull();
  });
  it("does not chain two people together through a voice in between", () => {
    const sets = together([voice("a", 0), voice("b", 45), voice("c", 90)]);
    expect(sets.map((s) => s.length).sort()).toEqual([1, 2]);
  });
});
