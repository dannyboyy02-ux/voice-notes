import { describe, expect, it } from "vitest";
import { currentLine, locate, nextSpeed, sourcesFor, toTimeline } from "./playback";

describe("playback", () => {
  const single = sourcesFor({ id: "r", duration_ms: 60_000 }, null);
  it("plays a plain recording as one file", () => {
    expect(locate(single, 12_000)).toEqual({ index: 0, local_ms: 12_000 });
    expect(toTimeline(single, 0, 12_000)).toBe(12_000);
  });

  // A merged conversation: recording 1 plays 0-20 s of its file, recording 2 starts on the timeline at 18 s
  // (the two overlapped) and plays from 5 s into its own file.
  const merged = sourcesFor({ id: "m", duration_ms: 50_000 }, [
    { recording_id: "a", title: null, started_at: "", offset_ms: 0, from_ms: 0, to_ms: 20_000, seam: { kind: "first" } },
    { recording_id: "b", title: null, started_at: "", offset_ms: 18_000, from_ms: 5_000, to_ms: 32_000, seam: { kind: "gap", gap_ms: 0 } },
  ]);
  it("finds the right recording and place for a moment of a merged conversation", () => {
    expect(locate(merged, 10_000)).toEqual({ index: 0, local_ms: 10_000 });
    expect(locate(merged, 25_000)).toEqual({ index: 1, local_ms: 7_000 });
    expect(toTimeline(merged, 1, 7_000)).toBe(25_000);
  });
  it("plays a moment past the end of the last recording from its end", () => {
    expect(locate(merged, 99_000)).toEqual({ index: 1, local_ms: 32_000 });
  });

  it("highlights the line being spoken", () => {
    const starts = [0, 4000, 9000, 15000];
    expect(currentLine(starts, 0)).toBe(0);
    expect(currentLine(starts, 8999)).toBe(1);
    expect(currentLine(starts, 20000)).toBe(3);
    expect(currentLine([], 5)).toBe(-1);
  });
  it("cycles the speed", () => {
    expect([1, 1.25, 1.5, 2].map(nextSpeed)).toEqual([1.25, 1.5, 2, 1]);
  });
});
