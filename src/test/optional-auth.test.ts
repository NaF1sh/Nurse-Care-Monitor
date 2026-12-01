import { describe, expect, it } from "vitest";
import { assertSubjectAllowed, DEMO_SUBJECT_IDS, SIGN_IN_REQUIRED_MESSAGE } from "@/lib/optional-auth";
import { SIM_NURSES } from "@/lib/simulation";

describe("simulation access without a session", () => {
  it("covers exactly the five showcase nurses", () => {
    expect([...DEMO_SUBJECT_IDS].sort()).toEqual(SIM_NURSES.map((n) => n.code).sort());
    expect(DEMO_SUBJECT_IDS.size).toBe(5);
  });

  it("lets visitors use the demo nurses", () => {
    for (const code of DEMO_SUBJECT_IDS) expect(() => assertSubjectAllowed(null, code)).not.toThrow();
  });

  it("blocks visitors from other subjects", () => {
    expect(() => assertSubjectAllowed(null, "audit-fresh-001")).toThrow(SIGN_IN_REQUIRED_MESSAGE);
    expect(() => assertSubjectAllowed(null, "n-001")).toThrow(SIGN_IN_REQUIRED_MESSAGE);
  });

  it("lets signed-in users use any subject", () => {
    expect(() => assertSubjectAllowed("user-123", "audit-fresh-001")).not.toThrow();
    expect(() => assertSubjectAllowed("user-123", "N-001")).not.toThrow();
  });
});
