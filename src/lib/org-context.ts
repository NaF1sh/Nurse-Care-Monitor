/**
 * Organization (hospital) context for signed-in users. Built from the `my_context()` RPC added in
 * migration 0001. Pure helpers so the selection and cache-scoping rules are unit-testable.
 * The database (RLS) is the security boundary; this only decides what the UI asks for.
 */
export type HospitalRole = "hospital_admin" | "supervisor" | "nurse";

export interface OrgDepartment {
  id: string;
  code: string;
  name: string;
}

export interface OrgMembership {
  membership_id: string;
  hospital_id: string;
  hospital_slug: string;
  hospital_name: string;
  hospital_status: "pending" | "active" | "suspended";
  timezone: string;
  role: HospitalRole;
  departments: OrgDepartment[];
}

/**
 * demo: synthetic client-side workspace (no database identity).
 * legacy: migration 0001 not applied yet; the pre-existing single-tenant behaviour applies.
 * onboarding: signed in, but no usable (active hospital + active membership) workspace.
 * ready: an active hospital workspace is selected.
 */
export type OrgStatus = "demo" | "loading" | "legacy" | "onboarding" | "ready" | "error";

export interface OrgState {
  status: OrgStatus;
  isPlatformAdmin: boolean;
  emailVerified: boolean;
  memberships: OrgMembership[];
  activeHospitalId: string | null;
  activeRole: HospitalRole | null;
  departments: OrgDepartment[];
}

export const EMPTY_ORG: OrgState = {
  status: "loading",
  isPlatformAdmin: false,
  emailVerified: false,
  memberships: [],
  activeHospitalId: null,
  activeRole: null,
  departments: [],
};

const ROLES: readonly HospitalRole[] = ["hospital_admin", "supervisor", "nurse"];
const STATUSES = ["pending", "active", "suspended"] as const;
const isStr = (v: unknown): v is string => typeof v === "string" && v.length > 0;

interface RawContext {
  is_platform_admin?: unknown;
  email_verified?: unknown;
  memberships?: unknown;
}
interface RawMembership {
  membership_id?: unknown;
  hospital_id?: unknown;
  hospital_slug?: unknown;
  hospital_name?: unknown;
  hospital_status?: unknown;
  timezone?: unknown;
  role?: unknown;
  departments?: unknown;
}

/** Strictly parses the RPC reply; anything malformed is dropped rather than trusted. */
export function parseOrgContext(raw: unknown): {
  isPlatformAdmin: boolean;
  emailVerified: boolean;
  memberships: OrgMembership[];
} {
  const obj = (raw && typeof raw === "object" ? raw : {}) as RawContext;
  const list = Array.isArray(obj.memberships) ? obj.memberships : [];
  const memberships: OrgMembership[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const m = item as RawMembership;
    if (!isStr(m.membership_id) || !isStr(m.hospital_id) || !isStr(m.hospital_name)) continue;
    if (!ROLES.includes(m.role as HospitalRole)) continue;
    if (!STATUSES.includes(m.hospital_status as (typeof STATUSES)[number])) continue;
    const departments = (Array.isArray(m.departments) ? m.departments : [])
      .filter(
        (d): d is OrgDepartment =>
          !!d &&
          typeof d === "object" &&
          isStr((d as OrgDepartment).id) &&
          isStr((d as OrgDepartment).code),
      )
      .map((d) => ({ id: d.id, code: d.code, name: typeof d.name === "string" ? d.name : d.code }));
    memberships.push({
      membership_id: m.membership_id,
      hospital_id: m.hospital_id,
      hospital_slug: isStr(m.hospital_slug) ? m.hospital_slug : "",
      hospital_name: m.hospital_name,
      hospital_status: m.hospital_status as OrgMembership["hospital_status"],
      timezone: isStr(m.timezone) ? m.timezone : "UTC",
      role: m.role as HospitalRole,
      departments,
    });
  }
  return {
    isPlatformAdmin: obj.is_platform_admin === true,
    emailVerified: obj.email_verified === true,
    memberships,
  };
}

/** Chooses the workspace: the stored choice if still usable, else the only/first active hospital. */
export function resolveOrgState(
  parsed: ReturnType<typeof parseOrgContext>,
  storedHospitalId: string | null,
): OrgState {
  const usable = parsed.memberships.filter((m) => m.hospital_status === "active");
  const active = usable.find((m) => m.hospital_id === storedHospitalId) ?? usable[0] ?? null;
  return {
    status: active ? "ready" : "onboarding",
    isPlatformAdmin: parsed.isPlatformAdmin,
    emailVerified: parsed.emailVerified,
    memberships: parsed.memberships,
    activeHospitalId: active?.hospital_id ?? null,
    activeRole: active?.role ?? null,
    departments: active?.departments ?? [],
  };
}

/** True when the RPC does not exist yet (migration 0001 not applied): keep the legacy behaviour. */
export function isContextUnavailable(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    /could not find the function/i.test(error.message ?? "")
  );
}

/**
 * Prefix for every data query key. Includes the account, the demo flag and the active hospital so a
 * workspace or account switch can never be served from another organization's cache entry.
 */
export function orgScopeKey(
  userId: string | null | undefined,
  isDemo: boolean,
  org: Pick<OrgState, "status" | "activeHospitalId">,
) {
  return [
    "org",
    userId ?? "anonymous",
    isDemo ? "demo" : org.status,
    org.activeHospitalId ?? "none",
  ] as const;
}

/** Data queries may run only for the demo, a selected workspace, or the legacy (pre-migration) mode. */
export function canQueryData(
  isDemo: boolean,
  org: Pick<OrgState, "status" | "activeHospitalId">,
): boolean {
  if (isDemo) return true;
  if (org.status === "legacy") return true;
  return org.status === "ready" && !!org.activeHospitalId;
}

export const activeHospitalStorageKey = (userId: string) => `nursecare-active-hospital:${userId}`;
