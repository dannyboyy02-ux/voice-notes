import { describe, expect, it } from "vitest";
import { missingMs } from "./away";

const RATE = 6; // bytes per millisecond at 48 kbps

describe("missingMs", () => {
  it("finds nothing missing when the audio kept coming", () => {
    expect(missingMs(60_000, 60_000 * RATE, RATE)).toBe(0);
  });
  it("does not mistake a quieter, smaller stretch for a gap", () => {
    expect(missingMs(60_000, 45_000 * RATE, RATE)).toBe(0);
  });
  it("counts the whole absence when only the seconds around it arrived", () => {
    expect(missingMs(64_000, 4_000 * RATE, RATE)).toBe(60_000);
  });
  it("counts the rest when the phone allowed a few seconds and then cut the microphone", () => {
    expect(missingMs(120_000, 30_000 * RATE, RATE)).toBe(90_000);
  });
  it("never reports more than the absence, and copes with nothing to judge by", () => {
    expect(missingMs(20_000, 0, RATE)).toBe(20_000);
    expect(missingMs(0, 0, RATE)).toBe(0);
    expect(missingMs(20_000, 10, 0)).toBe(0);
  });
});
