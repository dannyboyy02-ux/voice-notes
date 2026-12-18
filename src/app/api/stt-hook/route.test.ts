import { beforeEach, describe, expect, it, vi } from "vitest";

const ran = vi.fn();
vi.mock("next/server", () => ({ after: (fn: () => unknown) => { ran(); return fn; } }));
vi.mock("@/lib/server/tick", () => ({ runUntilIdle: vi.fn(async () => 0) }));
const { POST } = await import("./route");
const { STT_HOOK_HEADER, sttHookSecret } = await import("@/lib/server/stt");

beforeEach(() => {
  vi.stubEnv("ASSEMBLYAI_API_KEY", "aai-test-key");
  vi.stubEnv("OWNER_USER_ID", "11111111-1111-4111-8111-111111111111");
  ran.mockReset();
});
const call = (secret?: string) => POST(new Request("https://app.test/api/stt-hook", { method: "POST", headers: secret ? { [STT_HOOK_HEADER]: secret } : {}, body: "{}" }));

describe("/api/stt-hook", () => {
  it("starts the worker when the speech service calls with the right secret", async () => {
    expect((await call(sttHookSecret())).status).toBe(200);
    expect(ran).toHaveBeenCalledTimes(1);
  });
  it("refuses a call without the secret, or with a wrong one, and does nothing", async () => {
    expect((await call()).status).toBe(403);
    expect((await call("0".repeat(64))).status).toBe(403);
    expect(ran).not.toHaveBeenCalled();
  });
});
