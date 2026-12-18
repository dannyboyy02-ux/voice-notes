import { describe, expect, it } from "vitest";
import { applyNames, cleanName, readNames, speakerName } from "./speakers";

describe("speaker names", () => {
  it("shows a name once given, and the label until then", () => {
    expect(speakerName("B", { B: "Sam" })).toBe("Sam");
    expect(speakerName("C", { B: "Sam" })).toBe("Speaker C");
  });
  it("puts names into a summary written before the speakers were named", () => {
    expect(applyNames("Speaker B agreed to send Speaker A the survey; Speaker C was unsure.", { A: "Dan", B: "Sam" }))
      .toBe("Sam agreed to send Dan the survey; Speaker C was unsure.");
    expect(applyNames("Speakers Bob and Speaker AB", { A: "Dan" })).toBe("Speakers Bob and Speaker AB");
  });
  it("tidies what is typed and refuses what could be markup or a fake button", () => {
    expect(cleanName("  Sam   Lee \n")).toBe("Sam Lee");
    expect(cleanName("<b>Sam</b>⟦x⟧")).toBe("bSam/bx");
    expect(cleanName("x".repeat(60))).toHaveLength(40);
  });
  it("reads saved names, ignoring anything malformed", () => {
    expect(readNames({ A: "Dan", b: "x", C: 3, D: "  " })).toEqual({ A: "Dan" });
    expect(readNames(null)).toEqual({});
    expect(readNames(["A"])).toEqual({});
  });
});
