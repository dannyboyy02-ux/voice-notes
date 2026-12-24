import { describe, expect, it } from "vitest";
import { assignVoices, pickClips, sampleLength } from "./voices";

const line = (speaker: string, s: number, e: number) => ({ speaker, start_ms: s * 1000, end_ms: e * 1000 });

describe("pickClips", () => {
  it("takes the speaker's longest clean lines, trimmed and capped, about 20 seconds in all", () => {
    const lines = [line("A", 0, 30), line("B", 31, 33), line("B", 34, 44), line("A", 45, 46), line("B", 47, 59), line("B", 60, 61)];
    const clips = pickClips(lines, "B");
    expect(clips.every((c) => c.end_ms - c.start_ms <= 8000)).toBe(true);
    // The 12 s and 10 s lines are used (each capped at 8 s), and the 2 s line tops it up; the 1 s line is too short.
    expect(sampleLength(clips)).toBe(8000 + 8000 + 1500);
    expect(clips.map((c) => c.start_ms)).toEqual([31250, 34250, 47250]);
  });
  it("skips lines where someone else is also talking", () => {
    const lines = [line("A", 0, 10), line("B", 5, 15), line("B", 20, 30)];
    expect(pickClips(lines, "B").map((c) => c.start_ms)).toEqual([20250]);
  });
  it("returns nothing for a speaker who barely spoke", () => {
    expect(pickClips([line("A", 0, 1)], "A")).toEqual([]);
  });
});

describe("assignVoices", () => {
  const lines = [line("A", 0, 20), line("B", 20, 30), line("A", 30, 40), line("C", 40, 42)];
  it("names each speaker after the remembered voice heard over most of their speaking", () => {
    const segments = [
      { start: 0, end: 20, match: "sam" }, { start: 20, end: 30, match: "dan" }, { start: 30, end: 40, match: "sam" }, { start: 40, end: 42, match: null },
    ];
    expect(assignVoices(lines, segments)).toEqual({ A: "sam", B: "dan" });
  });
  it("leaves a speaker unnamed when a voice matches only a little of what they said", () => {
    expect(assignVoices(lines, [{ start: 0, end: 5, match: "sam" }])).toEqual({});
  });
  it("gives each voice to one speaker only, the one it matched most", () => {
    const segments = [{ start: 0, end: 20, match: "sam" }, { start: 20, end: 30, match: "sam" }, { start: 30, end: 40, match: "sam" }];
    expect(assignVoices(lines, segments)).toEqual({ A: "sam" });
  });
});
