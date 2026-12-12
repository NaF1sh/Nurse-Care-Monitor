import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@tanstack/react-start", () => {
  const chain = { inputValidator: () => ({ handler: (handler: unknown) => handler }) };
  return { createServerFn: () => ({ ...chain, middleware: () => chain }) };
});
vi.mock("@/lib/optional-auth", () => ({ optionalSupabaseAuth: {} }));
import { askNurseCare, type ChatReply } from "@/lib/assistant.functions";
const ask = askNurseCare as unknown as (input: {
  data: { messages: { role: "user"; text: string }[] };
}) => Promise<ChatReply>;
const input = { data: { messages: [{ role: "user" as const, text: "Who needs support?" }] } };
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
describe("assistant provider failure", () => {
  it("explains missing configuration without a provider call", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    expect(await ask(input)).toMatchObject({ ok: false, reason: "not_configured" });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("handles invalid provider JSON", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-only");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => {
          throw new Error("invalid JSON");
        },
      }),
    );
    expect(await ask(input)).toMatchObject({ ok: false, reason: "model_error" });
  });
  it("handles rate limiting without claiming an action was taken", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-only");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 429 }));
    expect(await ask(input)).toMatchObject({ ok: false, reason: "rate_limited" });
  });
});
