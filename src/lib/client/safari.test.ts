import { describe, expect, it } from "vitest";
import { safariAddress } from "./safari";

describe("safariAddress", () => {
  it("keeps the site and asks iPhone for Safari", () => {
    expect(safariAddress("https://notes.example.com")).toBe("x-safari-https://notes.example.com/?record");
  });
});
