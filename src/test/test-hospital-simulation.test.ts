import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { availableBandCodes, relabelForHospital, type SimulatedBandLink } from "@/lib/simulated-bands";

const push = vi.hoisted(() => vi.fn());
vi.mock("@/lib/live-alerts", () => ({ pushAlert: push }));

const NURSE = "40000000-0000-4000-8000-000000000004";
const links: SimulatedBandLink[] = [{ band_code: "N-002", nurse_id: NURSE, full_name: "Test Nurse Mina", ward: "ICU" }];
const band = (code: string, extra: Record<string, unknown> = {}) => ({
  code, name: `Demo Nurse ${code}`, ward: "Emergency", phase: "prediction", stress_level: "high" as const,
  result_at: new Date().toISOString(), minutes_date: null, minutes_normal: 0, minutes_moderate: 0, minutes_high: 0, ...extra,
});

describe("simulated bands in a test hospital", () => {
  it("shows only linked bands, under the test nurse's own name and ward", () => {
    const rows = relabelForHospital([band("N-001"), band("N-002")], links);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ code: "N-002", name: "Test Nurse Mina", ward: "ICU", nurse_id: NURSE });
    expect(relabelForHospital([band("N-001")], [])).toEqual([]);
  });

  it("offers free bands plus the nurse's own band", () => {
    const all = ["N-001", "N-002", "N-003"];
    expect(availableBandCodes(all, links, "other")).toEqual(["N-001", "N-003"]);
    expect(availableBandCodes(all, links, NURSE)).toEqual(all);
  });
});

describe("test hospital alerts", () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    vi.resetModules(); push.mockClear(); store.clear();
    vi.stubGlobal("window", {});
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("labels alerts simulated, opens the nurse profile, and never writes the demo store", async () => {
    const { applyTestHospitalBand } = await import("@/lib/sim-bridge");
    const [row] = relabelForHospital([band("N-002")], links);
    applyTestHospitalBand([row!]);
    applyTestHospitalBand([row!]); // repeated result: no new alert
    expect(push).toHaveBeenCalledTimes(1);
    expect(push.mock.calls[0]![0]).toMatchObject({ level: "urgent", href: `/nurses/${NURSE}`, ward: "ICU" });
    expect(push.mock.calls[0]![0].title).toMatch(/^\[Simulated\] Test Nurse Mina/);
    expect(push.mock.calls[0]![0].detail).toMatch(/simulated readings, not a measurement/);
    expect(store.size).toBe(0);
  });

  it("ignores stale results", async () => {
    const { applyTestHospitalBand } = await import("@/lib/sim-bridge");
    const [row] = relabelForHospital([band("N-002", { result_at: new Date(Date.now() - 10 * 60_000).toISOString() })], links);
    applyTestHospitalBand([row!]);
    expect(push).not.toHaveBeenCalled();
  });
});

describe("assistant in a test hospital", () => {
  afterEach(() => vi.unstubAllGlobals());
  const rpcClient = (enabled: boolean, roster: unknown[] = []) => ({
    rpc: vi.fn(async (fn: string) => (fn === "hospital_simulation_enabled" ? { data: enabled, error: null } : { data: roster, error: null })),
  });

  it("validates the hospital id", async () => {
    const { validateChat } = await import("@/lib/assistant.functions");
    const messages = [{ role: "user" as const, text: "hi" }];
    expect(validateChat({ messages }).hospitalId).toBeNull();
    expect(validateChat({ messages, hospitalId: NURSE }).hospitalId).toBe(NURSE);
    expect(() => validateChat({ messages, hospitalId: "x' or 1=1" })).toThrow(/Invalid hospital/);
  });

  it("loads a roster only for a signed-in member of a test hospital", async () => {
    const { loadTestRoster } = await import("@/lib/assistant.functions");
    expect(await loadTestRoster(null, NURSE)).toBeNull();
    expect(await loadTestRoster(rpcClient(false), NURSE)).toBeNull();
    const ok = rpcClient(true, [{ band_code: "N-002", nurse_id: NURSE, full_name: "Test Nurse Mina", ward: "ICU" }]);
    expect(await loadTestRoster(ok, NURSE)).toEqual([{ band_code: "N-002", full_name: "Test Nurse Mina", ward: "ICU" }]);
  });

  it("tools use the roster, label simulated data, and never invent workload", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify([band("N-002"), band("N-001")]), { status: 200 })));
    const { listNurses, recommendNurse } = await import("@/lib/nurse-tools");
    const cfg = { supabaseUrl: "https://x.test", supabaseKey: "k", roster: [{ band_code: "N-002", full_name: "Test Nurse Mina", ward: "ICU" }] };
    const list = await listNurses(cfg);
    expect(list).toMatch(/Test Nurse Mina \(ICU, simulated band N-002\): High/);
    expect(list).not.toMatch(/Demo Nurse/);
    expect(list).toMatch(/simulated \(not measurements\)/);
    expect(await recommendNurse(cfg, "ICU", "help", true)).toMatch(/^No recommendation/);
  });
});
