import { describe, expect, it } from "vitest";
import { assertSubjectAllowed, SIGN_IN_REQUIRED_MESSAGE } from "@/lib/optional-auth";
import { browserSubjectKey, demoSubjectId, isDemoSubjectId, SIM_NURSES } from "@/lib/simulation";

function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

describe("per-browser demo subjects", () => {
  it("keeps one stable key per browser and different keys across browsers", () => {
    const a = memoryStorage();
    const keyA = browserSubjectKey(a);
    expect(keyA).toMatch(/^[a-z0-9]{10}$/);
    expect(browserSubjectKey(a)).toBe(keyA);
    expect(browserSubjectKey(memoryStorage())).not.toBe(keyA);
  });

  it("still works when storage throws", () => {
    const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    expect(browserSubjectKey(broken)).toMatch(/^[a-z0-9]{10}$/);
  });

  it("gives the same on-screen nurse different model subjects in different browsers", () => {
    const one = demoSubjectId("N-001", browserSubjectKey(memoryStorage()));
    const two = demoSubjectId("N-001", browserSubjectKey(memoryStorage()));
    expect(one).not.toBe(two);
    expect(one.length).toBeLessThanOrEqual(40);
  });

  it("recognises only per-browser copies of the five demo nurses", () => {
    for (const n of SIM_NURSES) expect(isDemoSubjectId(demoSubjectId(n.code, "abc123xyz9"))).toBe(true);
    expect(isDemoSubjectId("N-001")).toBe(false);
    expect(isDemoSubjectId("N-006-abc123xyz9")).toBe(false);
    expect(isDemoSubjectId("N-001-ABC123XYZ9")).toBe(false);
    expect(isDemoSubjectId("N-001-abc123")).toBe(false);
    expect(isDemoSubjectId("audit-fresh-001")).toBe(false);
  });
});

describe("simulation access without a session", () => {
  it("lets visitors use their own copies of the demo nurses", () => {
    for (const n of SIM_NURSES) expect(() => assertSubjectAllowed(null, demoSubjectId(n.code, "k3f9x2ab7q"))).not.toThrow();
  });

  it("blocks visitors from shared codes and other subjects", () => {
    expect(() => assertSubjectAllowed(null, "N-001")).toThrow(SIGN_IN_REQUIRED_MESSAGE);
    expect(() => assertSubjectAllowed(null, "audit-fresh-001")).toThrow(SIGN_IN_REQUIRED_MESSAGE);
    expect(() => assertSubjectAllowed(null, "N-009-k3f9x2ab7q")).toThrow(SIGN_IN_REQUIRED_MESSAGE);
  });

  it("lets signed-in users use any subject", () => {
    expect(() => assertSubjectAllowed("user-123", "audit-fresh-001")).not.toThrow();
    expect(() => assertSubjectAllowed("user-123", "N-001")).not.toThrow();
  });
});
