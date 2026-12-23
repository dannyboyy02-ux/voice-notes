import { describe, expect, it } from "vitest";
import { askedToRecord, linkFrom, safariAddress } from "./safari";

describe("handing a recording to Safari", () => {
  it("keeps the site, asks iPhone for Safari and says when", () => {
    expect(safariAddress("https://notes.example.com", 1000, "abc")).toBe("x-safari-https://notes.example.com/?record=1000#abc");
  });
  it("takes only a full random id as the link", () => {
    const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
    expect(linkFrom(`#${id}`)).toBe(id);
    for (const h of ["", "#", "#abc", `#${id}x`, "#*"]) expect(linkFrom(h)).toBeNull();
  });
  it("starts only for a tap just now, never for an old or incomplete address", () => {
    const now = 1_800_000_000_000;
    expect(askedToRecord(`?record=${now - 2000}`, now)).toBe(true);
    expect(askedToRecord(`?record=${now - 61_000}`, now)).toBe(false);
    for (const s of ["", "?record", "?record=", "?record=yes"]) expect(askedToRecord(s, now)).toBe(false);
  });
});
