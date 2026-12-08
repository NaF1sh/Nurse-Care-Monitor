import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import {
  EMPTY_ORG,
  canQueryData,
  isContextUnavailable,
  orgScopeKey,
  parseOrgContext,
  resolveOrgState,
} from "@/lib/org-context";

const membership = (id: string, status = "active", role = "supervisor") => ({
  membership_id: `m-${id}`,
  hospital_id: id,
  hospital_slug: id,
  hospital_name: `Hospital ${id}`,
  hospital_status: status,
  timezone: "UTC",
  role,
  departments: [{ id: `d-${id}`, code: "ICU", name: "ICU" }],
});

describe("organization context", () => {
  it("drops malformed memberships instead of trusting them", () => {
    const parsed = parseOrgContext({
      is_platform_admin: "yes",
      memberships: [
        membership("a"),
        { ...membership("b"), role: "owner" },
        { hospital_id: "c" },
        null,
      ],
    });
    expect(parsed.isPlatformAdmin).toBe(false);
    expect(parsed.memberships.map((m) => m.hospital_id)).toEqual(["a"]);
  });

  it("keeps a stored workspace only while it is still active, else falls back", () => {
    const parsed = parseOrgContext({
      memberships: [membership("a"), membership("b", "active", "hospital_admin")],
    });
    expect(resolveOrgState(parsed, "b")).toMatchObject({
      status: "ready",
      activeHospitalId: "b",
      activeRole: "hospital_admin",
    });
    expect(resolveOrgState(parsed, "gone").activeHospitalId).toBe("a");
    const suspended = parseOrgContext({ memberships: [membership("a", "suspended")] });
    expect(resolveOrgState(suspended, "a")).toMatchObject({
      status: "onboarding",
      activeHospitalId: null,
      departments: [],
    });
    expect(resolveOrgState(parseOrgContext({}), null).status).toBe("onboarding");
  });

  it("only demo, legacy or a selected workspace may request data", () => {
    expect(canQueryData(true, EMPTY_ORG)).toBe(true);
    expect(canQueryData(false, { status: "legacy", activeHospitalId: null })).toBe(true);
    expect(canQueryData(false, { status: "ready", activeHospitalId: "a" })).toBe(true);
    for (const status of ["loading", "onboarding", "error"] as const) {
      expect(canQueryData(false, { status, activeHospitalId: null })).toBe(false);
    }
  });

  it("treats a missing my_context RPC as the pre-migration legacy mode only", () => {
    expect(isContextUnavailable({ code: "PGRST202" })).toBe(true);
    expect(isContextUnavailable({ code: "42883" })).toBe(true);
    expect(isContextUnavailable({ code: "42501", message: "permission denied" })).toBe(false);
    expect(isContextUnavailable(null)).toBe(false);
  });
});

describe("organization-aware query caching", () => {
  it("never serves one workspace's or account's cached data to another", () => {
    const qc = new QueryClient();
    const keyA = [
      ...orgScopeKey("u1", false, { status: "ready", activeHospitalId: "a" }),
      "nurses",
    ];
    const keyB = [
      ...orgScopeKey("u1", false, { status: "ready", activeHospitalId: "b" }),
      "nurses",
    ];
    const keyOtherUser = [
      ...orgScopeKey("u2", false, { status: "ready", activeHospitalId: "a" }),
      "nurses",
    ];
    const keyDemo = [
      ...orgScopeKey("u1", true, { status: "demo", activeHospitalId: null }),
      "nurses",
    ];
    qc.setQueryData(keyA, ["hospital A nurse"]);
    expect(qc.getQueryData(keyB)).toBeUndefined();
    expect(qc.getQueryData(keyOtherUser)).toBeUndefined();
    expect(qc.getQueryData(keyDemo)).toBeUndefined();
    expect(new Set([keyA, keyB, keyOtherUser, keyDemo].map((k) => JSON.stringify(k))).size).toBe(4);
  });
});
