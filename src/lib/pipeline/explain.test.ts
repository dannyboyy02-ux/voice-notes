import { describe, expect, it } from "vitest";
import { explainFailure } from "./explain";

// The error from the owner's phone, 17 December 2026, word for word.
const CLAUDE_401 = '401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"},"request_id":"req_011Ci4Dr3RfNFuJfVKL2yumo"}';

describe("explainFailure", () => {
  it("says which key Claude refused and what to do", () => {
    const text = explainFailure("extracting", CLAUDE_401)!;
    expect(text).toContain("Claude refused the app's API key");
    expect(text).toContain("ANTHROPIC_API_KEY");
    expect(text).toContain("tap Retry");
  });
  it("names the speech service's key when transcription was refused", () => {
    expect(explainFailure("transcribing", "Authentication error, API token missing/invalid")).toContain("ASSEMBLYAI_API_KEY");
  });
  it("explains running out of credit and being busy", () => {
    expect(explainFailure("extracting", '400 {"error":{"message":"Your credit balance is too low to access the Anthropic API."}}')).toContain("out of credit");
    expect(explainFailure("extracting", "529 overloaded_error")).toContain("busy");
  });
  it("leaves anything else as it came", () => {
    expect(explainFailure("transcribing", "The speech service reported an error.")).toBe("The speech service reported an error.");
    expect(explainFailure(null, CLAUDE_401)).toBe(CLAUDE_401);
    expect(explainFailure("extracting", null)).toBeNull();
  });
});
