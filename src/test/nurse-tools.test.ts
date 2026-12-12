import { afterEach, describe, expect, it, vi } from "vitest";
import { getBandHistory, getWardStatus } from "@/lib/nurse-tools";
const cfg = { supabaseUrl: "https://example.test", supabaseKey: "public-test" };
afterEach(() => vi.unstubAllGlobals());
describe("assistant data provenance", () => {
  it("labels stale model results as unavailable rather than current", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue({
          ok: true,
          json: async () => [
            {
              code: "N-001",
              name: "Demo Nurse Ayesha",
              ward: "ICU",
              phase: "prediction",
              stress_level: "normal",
              result_at: "2000-01-01T00:00:00Z",
            },
          ],
        }),
    );
    expect(await getWardStatus(cfg)).toContain("Band results are not available right now");
  });
  it("uses explicit fictional fallback on network failure", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    expect(await getWardStatus(cfg)).toContain("sample stress is used");
  });
  it("reports sample counts rather than inventing duration", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          { code: "N-001", name: "Demo Nurse Ayesha", ward: "ICU", phase: "prediction" },
        ],
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () =>
          [0, 1].map((i) => ({
            at: new Date(Date.now() - i * 30000).toISOString(),
            phase: "prediction",
            model_state: "ALERT",
            high_stress_probability: 0.8,
            avg_hr: 90,
          })),
      });
    vi.stubGlobal("fetch", fetcher);
    const result = await getBandHistory(cfg, "Ayesha");
    expect(result).toContain("counts, not minutes");
    expect(result).toContain("ALERT 2");
    expect(result).toContain("not a diagnosis");
  });
});
