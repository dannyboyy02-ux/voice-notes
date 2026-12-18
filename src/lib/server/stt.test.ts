import { beforeEach, describe, expect, it, vi } from "vitest";

const submit = vi.fn();
vi.mock("assemblyai", () => ({ AssemblyAI: class { transcripts = { submit, get: vi.fn(), delete: vi.fn() }; } }));
const { keytermsFrom, submitTranscript } = await import("./stt");

beforeEach(() => {
  vi.stubEnv("ASSEMBLYAI_API_KEY", "test");
  submit.mockReset();
});

describe("teaching the speech service the names it will hear", () => {
  it("sends known names as key terms", async () => {
    submit.mockResolvedValue({ id: "t1" });
    expect(await submitTranscript("https://audio", ["Sam", "Priya Shah"])).toBe("t1");
    expect(submit).toHaveBeenCalledWith({ audio_url: "https://audio", speaker_labels: true, keyterms_prompt: ["Sam", "Priya Shah"] });
  });
  it("sends the job again without them if the service refuses them, so no transcript is lost", async () => {
    submit.mockRejectedValueOnce(new Error("keyterms_prompt is not supported for this model")).mockResolvedValueOnce({ id: "t2" });
    expect(await submitTranscript("https://audio", ["Sam"])).toBe("t2");
    expect(submit).toHaveBeenLastCalledWith({ audio_url: "https://audio", speaker_labels: true });
  });
  it("sends a plain job when there are no names", async () => {
    submit.mockResolvedValue({ id: "t3" });
    await submitTranscript("https://audio");
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledWith({ audio_url: "https://audio", speaker_labels: true });
  });
  it("keeps names unique, short, and at most 100", () => {
    expect(keytermsFrom(["Sam", "sam", "  Priya  Shah ", "a b c d e f g", ""])).toEqual(["Sam", "Priya Shah"]);
    expect(keytermsFrom(Array.from({ length: 150 }, (_, i) => `Name${i}`))).toHaveLength(100);
  });
});

describe("the speech service calls back when a transcript is ready", () => {
  it("asks for a call to the app's address, with a secret only this server knows", async () => {
    submit.mockResolvedValue({ id: "t4" });
    const { STT_HOOK_HEADER, sttHookSecret } = await import("./stt");
    await submitTranscript("https://audio", [], "https://app.test/api/stt-hook");
    expect(submit).toHaveBeenCalledWith({
      audio_url: "https://audio", speaker_labels: true,
      webhook_url: "https://app.test/api/stt-hook", webhook_auth_header_name: STT_HOOK_HEADER, webhook_auth_header_value: sttHookSecret(),
    });
    expect(sttHookSecret()).toMatch(/^[0-9a-f]{64}$/);
  });
});
