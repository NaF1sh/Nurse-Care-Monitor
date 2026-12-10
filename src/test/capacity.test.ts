import { describe, expect, it } from "vitest";
import { computeCapacity, isProtected, recommendForRequest, startRecoveryBuffer, wardStrain, type NurseState, type Workload } from "@/lib/capacity";

const light: Workload = { patients: 3, highAcuity: 0, pendingTasks: 0, hoursOnShift: 3, missedBreaks: 0, heavyTasksToday: 0 };
const heavy: Workload = { patients: 7, highAcuity: 3, pendingTasks: 4, hoursOnShift: 10, missedBreaks: 2, heavyTasksToday: 4 };

const nurse = (over: Partial<NurseState>): NurseState => ({
  id: over.id ?? "n", name: over.name ?? "N", ward: "ICU", onDuty: true, stress: "normal", trend: "steady", workload: light, ...over,
});

describe("computeCapacity", () => {
  it("calm nurse with a light load is green", () => expect(computeCapacity(nurse({})).colour).toBe("green"));
  it("stressed nurse with a heavy load is red", () => expect(computeCapacity(nurse({ stress: "high", workload: heavy })).colour).toBe("red"));
  it("high stress is never green", () => expect(computeCapacity(nurse({ stress: "high", workload: { ...light, patients: 0 } })).colour).not.toBe("green"));
  it("no stress and no workload is unknown", () => expect(computeCapacity({ stress: "unknown", trend: "unknown" }).colour).toBe("unknown"));
  it("marks a stress-only estimate", () => expect(computeCapacity({ stress: "normal", trend: "steady" }).basis).toBe("stress_only"));
});

describe("recovery buffer", () => {
  it("protects until it ends", () => {
    const now = Date.now();
    expect(isProtected({ protectedUntil: startRecoveryBuffer(now) }, now + 60_000)).toBe(true);
    expect(isProtected({ protectedUntil: startRecoveryBuffer(now) }, now + 31 * 60_000)).toBe(false);
  });
  it("ends early when the nurse taps I'm ready", () => {
    expect(isProtected({ protectedUntil: startRecoveryBuffer(), readyOverride: true })).toBe(false);
  });
});

describe("recommendForRequest", () => {
  const team = [
    nurse({ id: "a", name: "Calm", workload: light }),
    nurse({ id: "b", name: "Busy", stress: "moderate", workload: { ...light, patients: 6, pendingTasks: 2 } }),
    nurse({ id: "c", name: "Overloaded", stress: "high", workload: heavy }),
    nurse({ id: "d", name: "Other ward", ward: "Surgery" }),
  ];

  it("puts the nurse with most capacity first and skips red nurses and other wards", () => {
    const r = recommendForRequest(team, { ward: "ICU", priority: "routine", heavy: false });
    expect(r.recommendations[0]?.nurse.id).toBe("a");
    expect(r.recommendations.map((x) => x.nurse.id)).not.toContain("c");
    expect(r.recommendations.map((x) => x.nurse.id)).not.toContain("d");
    expect(r.escalation).toBeNull();
  });

  it("never recommends the requester", () => {
    const r = recommendForRequest(team, { ward: "ICU", priority: "routine", heavy: false, requesterId: "a" });
    expect(r.recommendations.map((x) => x.nurse.id)).not.toContain("a");
  });

  it("prefers the nurse who has done less heavy work today", () => {
    const pair = [
      nurse({ id: "x", workload: { ...light, heavyTasksToday: 5 } }),
      nurse({ id: "y", workload: { ...light, heavyTasksToday: 0 } }),
    ];
    expect(recommendForRequest(pair, { ward: "ICU", priority: "routine", heavy: true }).recommendations[0]?.nurse.id).toBe("y");
  });

  it("respects the recovery buffer for urgent work only", () => {
    const team2 = [nurse({ id: "p", protectedUntil: startRecoveryBuffer() })];
    expect(recommendForRequest(team2, { ward: "ICU", priority: "urgent", heavy: false }).recommendations).toHaveLength(0);
    expect(recommendForRequest(team2, { ward: "ICU", priority: "routine", heavy: false }).recommendations).toHaveLength(1);
  });

  it("filters by skill", () => {
    const team3 = [nurse({ id: "s", skills: ["ventilator"] }), nurse({ id: "t" })];
    const r = recommendForRequest(team3, { ward: "ICU", priority: "routine", heavy: false, skill: "ventilator" });
    expect(r.recommendations.map((x) => x.nurse.id)).toEqual(["s"]);
  });

  it("escalates when nobody has capacity", () => {
    const r = recommendForRequest([nurse({ id: "c", stress: "high", workload: heavy })], { ward: "ICU", priority: "urgent", heavy: true });
    expect(r.recommendations).toHaveLength(0);
    expect(r.escalation).toMatch(/nursing supervisor/);
  });
});

describe("wardStrain", () => {
  it("is calm when everyone is green", () => expect(wardStrain([nurse({}), nurse({ id: "b" })], "ICU").level).toBe("calm"));
  it("is critical when nobody is green", () => {
    expect(wardStrain([nurse({ stress: "high", workload: heavy }), nurse({ id: "b", stress: "moderate", workload: heavy })], "ICU").level).toBe("critical");
  });
  it("handles a ward with no estimates", () => expect(wardStrain([{ id: "u", name: "U", ward: "ICU", onDuty: true, stress: "unknown", trend: "unknown" }], "ICU").message).toMatch(/No current/));
});
