// @vitest-environment node
/**
 * Real database policy tests: the actual migrations run inside an embedded PostgreSQL 17 (PGlite)
 * with a minimal Supabase shim (auth.users, auth.uid(), anon/authenticated/service_role and
 * Supabase's default grants). Each case runs in its own transaction and is rolled back.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "../../..");
const sql = (p: string) => readFileSync(path.join(root, p), "utf8");

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const H = { A: "10000000-0000-4000-8000-00000000000a", B: "10000000-0000-4000-8000-00000000000b" };
const D = {
  A_ICU: "20000000-0000-4000-8000-0000000000a1",
  A_ER: "20000000-0000-4000-8000-0000000000a2",
  B_ICU: "20000000-0000-4000-8000-0000000000b1",
  B_GEN: "20000000-0000-4000-8000-0000000000b2",
};
const M = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const N = (n: number) => `40000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const P = (n: number) => `50000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SHIFT = "70000000-0000-4000-8000-000000000001";
const USER = {
  aAdmin: 1,
  aIcuSup: 2,
  aErSup: 3,
  aNurse1: 4,
  aNurse2: 5,
  aNurse3: 6,
  bAdmin: 7,
  bIcuSup: 8,
  bNurse1: 9,
  multi: 10,
  revoked: 11,
  expired: 12,
  handover: 13,
  unverified: 14,
  platform: 15,
  outsider: 16,
  bGenSup: 17,
  selfHandover: 18,
} as const;

// Query rows are dynamic by nature in these SQL-level tests.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;
type Q = (text: string, params?: unknown[]) => Promise<Row[]>;
type Actor = number | "anon" | "service";

let db: PGlite;

/** Run fn as an actor inside a transaction that is always rolled back. */
async function as<T>(
  actor: Actor,
  fn: (q: Q, switchTo: (n: number) => Promise<void>) => Promise<T>,
  setup?: string,
): Promise<T> {
  await db.exec("BEGIN");
  try {
    if (setup) await db.exec(setup);
    const switchTo = async (n: number) => {
      await db.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [U(n)]);
    };
    if (actor === "service") await db.exec("SET LOCAL ROLE service_role");
    else if (actor === "anon") await db.exec("SET LOCAL ROLE anon");
    else {
      await db.exec("SET LOCAL ROLE authenticated");
      await switchTo(actor);
    }
    const q: Q = async (text, params) => (await db.query<Row>(text, params)).rows;
    return await fn(q, switchTo);
  } finally {
    await db.exec("ROLLBACK");
  }
}
/** Asserts a statement fails without aborting the surrounding transaction. */
async function fails(q: Q, stmt: string, re: RegExp) {
  await q("SAVEPOINT expect_failure");
  await expect(q(stmt)).rejects.toThrow(re);
  await q("ROLLBACK TO SAVEPOINT expect_failure");
}
const ids = (rows: Row[], key = "id") => rows.map((r) => r[key]).sort();
const count = async (actor: Actor, table: string, where = "true") =>
  as(actor, async (q) =>
    Number((await q(`SELECT count(*)::int AS c FROM public.${table} WHERE ${where}`))[0].c),
  );

beforeAll(async () => {
  db = new PGlite();
  await db.exec(sql("supabase/tests/supabase-shim.sql"));
  await db.exec(sql("drizzle/migrations/0000_nurse_stress_schema.sql"));
  await db.exec(sql("supabase/tests/legacy-seed.sql")); // pre-existing production-shaped data
  await db.exec(sql("drizzle/migrations/0001_multi_hospital_foundation.sql"));
  await db.exec(sql("drizzle/migrations/0002_nurse_notifications.sql"));
  await db.exec(sql("supabase/tests/multi-tenant-fixtures.sql"));
  await db.exec(sql("drizzle/migrations/0008_support_interventions.sql"));
  await db.exec(sql("drizzle/migrations/0003_demo_band_simulation.sql"));
  await db.exec(sql("drizzle/migrations/0009_test_hospital_simulation.sql"));
}, 120_000);
afterAll(async () => {
  await db?.close();
});

describe("1-4 cross-hospital isolation", () => {
  it("1 SELECT: each hospital sees only its own rows", async () => {
    expect(await count(USER.aAdmin, "nurses", `hospital_id = '${H.B}'`)).toBe(0);
    expect(await as(USER.aAdmin, async (q) => ids(await q("SELECT id FROM nurses")))).toEqual([
      N(4),
      N(5),
      N(6),
    ]);
    expect(await as(USER.bAdmin, async (q) => ids(await q("SELECT id FROM nurses")))).toEqual([
      N(9),
      N(19),
    ]);
    expect(await count(USER.aAdmin, "departments", `hospital_id = '${H.B}'`)).toBe(0);
    expect(await count(USER.aAdmin, "hospital_memberships", `hospital_id = '${H.B}'`)).toBe(0);
    expect(await count(USER.aAdmin, "hospitals")).toBe(1);
    expect(await count(USER.aAdmin, "audit_logs", `hospital_id = '${H.B}'`)).toBe(0);
  });
  it("2 INSERT into another hospital is rejected", async () => {
    await expect(
      as(USER.aAdmin, (q) =>
        q(`INSERT INTO nurses (hospital_id, nurse_code, full_name) VALUES ('${H.B}', 'X-1', 'X')`),
      ),
    ).rejects.toThrow(/row-level security/);
    await expect(
      as(USER.aAdmin, (q) =>
        q(`INSERT INTO departments (hospital_id, code, name) VALUES ('${H.B}', 'NEW', 'New')`),
      ),
    ).rejects.toThrow(/row-level security/);
    await expect(
      as(USER.aIcuSup, (q) =>
        q(
          `INSERT INTO manual_actions (nurse_id, action_type, created_by) VALUES ('${N(9)}', 'checked', '${U(2)}')`,
        ),
      ),
    ).rejects.toThrow(/row-level security/);
  });
  it("3 UPDATE of another hospital's rows affects nothing; moving ownership is refused", async () => {
    expect(
      await as(USER.aAdmin, (q) =>
        q(`UPDATE nurses SET full_name = 'Hijacked' WHERE id = '${N(9)}' RETURNING id`),
      ),
    ).toHaveLength(0);
    expect(
      await as(USER.aAdmin, (q) =>
        q(`UPDATE departments SET name = 'Hijacked' WHERE id = '${D.B_ICU}' RETURNING id`),
      ),
    ).toHaveLength(0);
    await expect(
      as(USER.aAdmin, (q) => q(`UPDATE nurses SET hospital_id = '${H.B}' WHERE id = '${N(4)}'`)),
    ).rejects.toThrow();
    // Even the trusted service role cannot re-home a resource.
    await expect(
      as("service", (q) => q(`UPDATE nurses SET hospital_id = '${H.B}' WHERE id = '${N(4)}'`)),
    ).rejects.toThrow(/ownership cannot be changed/);
  });
  it("4 DELETE is not granted to browser roles", async () => {
    for (const t of [
      "nurses",
      "departments",
      "hospital_memberships",
      "predictions",
      "consent_records",
      "audit_logs",
    ]) {
      await expect(as(USER.aAdmin, (q) => q(`DELETE FROM ${t}`))).rejects.toThrow(
        /permission denied/,
      );
    }
  });
});

describe("5 database-enforced cross-tenant references", () => {
  it("rejects relationships that span hospitals even for privileged writers", async () => {
    const owner = (stmt: string) => as("service", (q) => q(stmt));
    await expect(
      owner(
        `INSERT INTO nurses (hospital_id, department_id, nurse_code, full_name) VALUES ('${H.A}', '${D.B_ICU}', 'X-2', 'X')`,
      ),
    ).rejects.toThrow(/foreign key/);
    await expect(
      owner(
        `INSERT INTO staff_assignments (hospital_id, membership_id, department_id) VALUES ('${H.A}', '${M(2)}', '${D.B_ICU}')`,
      ),
    ).rejects.toThrow(/foreign key/);
    const bNurseMembership = `INSERT INTO hospital_memberships (id, hospital_id, user_id, role) VALUES ('${M(21)}', '${H.B}', '${U(16)}', 'nurse');`;
    await expect(
      as(
        "service",
        (q) =>
          q(
            `INSERT INTO nurses (hospital_id, membership_id, nurse_code, full_name) VALUES ('${H.A}', '${M(21)}', 'X-3', 'X')`,
          ),
        bNurseMembership,
      ),
    ).rejects.toThrow(/foreign key/);
    await expect(
      owner(
        `INSERT INTO manual_actions (nurse_id, prediction_id, action_type, created_by) VALUES ('${N(4)}', '${P(9)}', 'checked', '${U(2)}')`,
      ),
    ).rejects.toThrow();
    await expect(
      owner(
        `INSERT INTO predictions (nurse_id, hospital_id, stress_level) VALUES ('${N(9)}', '${H.A}', 'high')`,
      ),
    ).rejects.toThrow(/Cross-tenant/);
    await expect(
      owner(
        `INSERT INTO shifts (hospital_id, department_id, name, starts_at, ends_at) VALUES ('${H.A}', '${D.B_GEN}', 'S', now(), now() + interval '1 hour')`,
      ),
    ).rejects.toThrow(/foreign key/);
    await expect(
      owner(
        `INSERT INTO shifts (hospital_id, department_id, name, starts_at, ends_at) VALUES ('${H.A}', '${D.A_ICU}', 'S', now(), now() - interval '1 hour')`,
      ),
    ).rejects.toThrow(/shifts_end_after_start/);
  });
});

describe("6 hospital administrator scope", () => {
  it("manages its own hospital only, and cannot change its status", async () => {
    await as(USER.aAdmin, async (q) => {
      expect(
        await q(
          `INSERT INTO departments (hospital_id, code, name) VALUES ('${H.A}', 'PED', 'Pediatrics') RETURNING id`,
        ),
      ).toHaveLength(1);
      expect(
        await q(`UPDATE hospitals SET name = 'Renamed A' WHERE id = '${H.A}' RETURNING id`),
      ).toHaveLength(1);
      expect(
        await q(`UPDATE hospitals SET name = 'Renamed B' WHERE id = '${H.B}' RETURNING id`),
      ).toHaveLength(0);
      expect((await q("SELECT count(*)::int c FROM audit_logs"))[0].c).toBeGreaterThan(0);
    });
    await expect(
      as(USER.aAdmin, (q) => q(`UPDATE hospitals SET status = 'active' WHERE id = '${H.A}'`)),
    ).rejects.toThrow(/permission denied/);
    expect(
      await as(USER.aAdmin, async (q) => ids(await q("SELECT id FROM list_supervisors()"))),
    ).toEqual([U(2), U(3), U(10), U(12), U(13), U(18)].sort());
  });
  it("hospital policies are versioned and cannot disable mandatory protections", async () => {
    await as(USER.aAdmin, async (q) => {
      const v1 = await q(
        `INSERT INTO hospital_policies (hospital_id, settings) VALUES ('${H.A}', '{"default_shift_hours": 8}') RETURNING version`,
      );
      const v2 = await q(
        `INSERT INTO hospital_policies (hospital_id, settings) VALUES ('${H.A}', '{"raw_reading_retention_days": 30}') RETURNING version`,
      );
      expect([v1[0].version, v2[0].version]).toEqual([1, 2]);
    });
    await expect(
      as(USER.aAdmin, (q) =>
        q(
          `INSERT INTO hospital_policies (hospital_id, settings) VALUES ('${H.A}', '{"require_monitoring_consent": false}')`,
        ),
      ),
    ).rejects.toThrow(/mandatory/);
    await expect(
      as(USER.aAdmin, (q) =>
        q(
          `INSERT INTO hospital_policies (hospital_id, settings) VALUES ('${H.A}', '{"disable_rls": true}')`,
        ),
      ),
    ).rejects.toThrow(/Unknown policy setting/);
    await expect(
      as(USER.aIcuSup, (q) =>
        q(`INSERT INTO hospital_policies (hospital_id, settings) VALUES ('${H.A}', '{}')`),
      ),
    ).rejects.toThrow(/row-level security/);
  });
});

describe("7-9 supervisor, nurse and raw-data boundaries", () => {
  it("7 supervisors see only their current departments", async () => {
    expect(await as(USER.aIcuSup, async (q) => ids(await q("SELECT id FROM nurses")))).toEqual([
      N(4),
      N(5),
    ]);
    expect(await as(USER.aErSup, async (q) => ids(await q("SELECT id FROM nurses")))).toEqual([
      N(6),
    ]);
    expect(await as(USER.aIcuSup, async (q) => ids(await q("SELECT id FROM predictions")))).toEqual(
      [P(4)],
    ); // N(5) withdrew consent
    await as(USER.aErSup, async (q) => {
      await expect(
        q(
          `INSERT INTO manual_actions (nurse_id, action_type, created_by) VALUES ('${N(4)}', 'checked', '${U(3)}')`,
        ),
      ).rejects.toThrow(/row-level security/);
    });
    expect(
      await as(USER.aIcuSup, (q) =>
        q(
          `INSERT INTO manual_actions (nurse_id, prediction_id, action_type, created_by) VALUES ('${N(4)}', '${P(4)}', 'checked', '${U(2)}') RETURNING hospital_id`,
        ),
      ),
    ).toEqual([{ hospital_id: H.A }]);
  });
  it("8 nurses access their own records without any supervisor assignment", async () => {
    await as(USER.aNurse1, async (q) => {
      expect(ids(await q("SELECT id FROM nurses"))).toEqual([N(4)]);
      expect(await q("SELECT nurse_id FROM sensor_readings")).toEqual([{ nurse_id: N(4) }]);
      expect(ids(await q("SELECT id FROM predictions"))).toEqual([P(4)]);
      expect(await q("SELECT count(*)::int c FROM manual_actions")).toEqual([{ c: 1 }]);
    });
    // Consent withdrawal does not hide a nurse's own data from themselves.
    expect(await as(USER.aNurse2, async (q) => ids(await q("SELECT id FROM predictions")))).toEqual(
      [P(5)],
    );
  });
  it("9 raw physiological readings are hidden from admins, supervisors and platform admins", async () => {
    expect(await count(USER.aAdmin, "sensor_readings")).toBe(0);
    expect(await count(USER.aIcuSup, "sensor_readings")).toBe(0);
    expect(await count(USER.platform, "sensor_readings")).toBe(0);
    expect(await count(USER.platform, "predictions")).toBe(0);
    expect(await count(USER.platform, "nurses")).toBe(0);
  });
});

describe("10-11 hospital-scoped employee codes", () => {
  it("10 the same code may exist in different hospitals", async () => {
    expect(
      await count("service", "nurses", "nurse_code = 'N-001' AND hospital_id IS NOT NULL"),
    ).toBe(2);
    expect(
      await as(USER.bAdmin, (q) =>
        q(
          `INSERT INTO nurses (hospital_id, nurse_code, full_name) VALUES ('${H.B}', 'N-003', 'B3') RETURNING id`,
        ),
      ),
    ).toHaveLength(1);
  });
  it("11 duplicates inside one hospital are rejected", async () => {
    await expect(
      as(USER.aAdmin, (q) =>
        q(
          `INSERT INTO nurses (hospital_id, nurse_code, full_name) VALUES ('${H.A}', 'N-001', 'Dup')`,
        ),
      ),
    ).rejects.toThrow(/nurses_hospital_code_key/);
  });
});

describe("12-16 context-aware conditions", () => {
  it("12 an expired assignment grants nothing", async () => {
    expect(await count(USER.expired, "nurses")).toBe(0);
    await expect(
      as(USER.expired, (q) =>
        q(
          `INSERT INTO manual_actions (nurse_id, action_type, created_by) VALUES ('${N(4)}', 'checked', '${U(12)}')`,
        ),
      ),
    ).rejects.toThrow(/row-level security/);
    const ctx = await as(
      USER.expired,
      async (q) =>
        (await q("SELECT my_context() AS c"))[0].c as { memberships: { departments: unknown[] }[] },
    );
    expect(ctx.memberships[0]?.departments).toEqual([]);
  });
  it("13 an approved handover authorizes the current shift only", async () => {
    expect(await as(USER.handover, async (q) => ids(await q("SELECT id FROM nurses")))).toEqual([
      N(4),
      N(5),
    ]);
    expect(
      await as(USER.handover, (q) =>
        q(
          `INSERT INTO manual_actions (nurse_id, action_type, created_by) VALUES ('${N(4)}', 'follow_up', '${U(13)}') RETURNING id`,
        ),
      ),
    ).toHaveLength(1);
    expect(await count(USER.selfHandover, "nurses")).toBe(0); // self-claimed handover is not approved
    const ended = `UPDATE shifts SET starts_at = now() - interval '10 hours', ends_at = now() - interval '1 hour' WHERE id = '${SHIFT}';`;
    expect(
      await as(
        USER.handover,
        async (q) => (await q("SELECT count(*)::int c FROM nurses"))[0].c,
        ended,
      ),
    ).toBe(0);
  });
  it("14 membership revocation removes access immediately", async () => {
    expect(await count(USER.revoked, "nurses")).toBe(0);
    expect(await count(USER.revoked, "departments")).toBe(0);
    await as(USER.aAdmin, async (q, switchTo) => {
      await q(`SELECT update_membership('${M(2)}', NULL, 'revoked')`);
      await switchTo(USER.aIcuSup);
      expect(await q("SELECT id FROM nurses")).toEqual([]);
    });
  });
  it("15 hospital suspension blocks every member, including its admin", async () => {
    const suspend = `UPDATE hospitals SET status = 'suspended' WHERE id = '${H.A}';`;
    expect(
      await as(
        USER.aAdmin,
        async (q) => (await q("SELECT count(*)::int c FROM nurses"))[0].c,
        suspend,
      ),
    ).toBe(0);
    expect(
      await as(
        USER.aNurse1,
        async (q) => (await q("SELECT count(*)::int c FROM predictions"))[0].c,
        suspend,
      ),
    ).toBe(0);
    await expect(
      as(
        USER.aAdmin,
        (q) => q(`INSERT INTO departments (hospital_id, code, name) VALUES ('${H.A}', 'Z', 'Z')`),
        suspend,
      ),
    ).rejects.toThrow(/row-level security/);
    await expect(
      as(USER.aAdmin, (q) => q(`SELECT set_hospital_status('${H.B}', 'suspended')`)),
    ).rejects.toThrow(/Platform administrator/);
    await as(USER.platform, async (q, switchTo) => {
      await q(`SELECT set_hospital_status('${H.B}', 'suspended')`);
      await switchTo(USER.bAdmin);
      expect(await q("SELECT id FROM nurses")).toEqual([]);
    });
  });
  it("16 consent withdrawal blocks disclosure and future collection", async () => {
    await expect(
      as(USER.aIcuSup, (q) =>
        q(
          `INSERT INTO manual_actions (nurse_id, action_type, created_by) VALUES ('${N(5)}', 'checked', '${U(2)}')`,
        ),
      ),
    ).rejects.toThrow(/row-level security/);
    await expect(
      as("service", (q) =>
        q(`INSERT INTO sensor_readings (nurse_id, heart_rate) VALUES ('${N(5)}', 90)`),
      ),
    ).rejects.toThrow(/monitoring consent/);
    await expect(
      as("service", (q) =>
        q(`INSERT INTO predictions (nurse_id, stress_level) VALUES ('${N(5)}', 'high')`),
      ),
    ).rejects.toThrow(/monitoring consent/);
    await expect(
      as(USER.aIcuSup, (q) =>
        q(`SELECT grant_consent('${N(5)}', 'wellbeing_summary_sharing', 'v1')`),
      ),
    ).rejects.toThrow(/Only the nurse/);
    await as(USER.aNurse1, async (q, switchTo) => {
      await q(`SELECT revoke_consent('${N(4)}', 'wellbeing_summary_sharing')`);
      await switchTo(USER.aIcuSup);
      expect(await q("SELECT id FROM predictions")).toEqual([]);
    });
    await as(USER.aNurse2, async (q, switchTo) => {
      await q(`SELECT grant_consent('${N(5)}', 'physiological_monitoring', 'v2')`);
      await q(`SELECT grant_consent('${N(5)}', 'wellbeing_summary_sharing', 'v2')`);
      await switchTo(USER.aIcuSup);
      expect(ids(await q("SELECT id FROM predictions"))).toEqual([P(4), P(5)]);
    });
  });
});

describe("17 role escalation", () => {
  it("users cannot grant themselves roles or platform privileges", async () => {
    await expect(
      as(USER.aIcuSup, (q) =>
        q(`UPDATE hospital_memberships SET role = 'hospital_admin' WHERE user_id = '${U(2)}'`),
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      as(USER.outsider, (q) =>
        q(
          `INSERT INTO hospital_memberships (hospital_id, user_id, role) VALUES ('${H.A}', '${U(16)}', 'hospital_admin')`,
        ),
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      as(USER.aAdmin, (q) => q(`INSERT INTO platform_admins (user_id) VALUES ('${U(1)}')`)),
    ).rejects.toThrow(/permission denied/);
    await expect(
      as(USER.aIcuSup, (q) =>
        q(`INSERT INTO user_roles (user_id, role) VALUES ('${U(2)}', 'admin')`),
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      as(USER.aIcuSup, (q) => q(`SELECT update_membership('${M(3)}', 'hospital_admin', NULL)`)),
    ).rejects.toThrow(/Hospital administrator required/);
    await expect(
      as(USER.aAdmin, (q) => q(`SELECT update_membership('${M(1)}', 'nurse', NULL)`)),
    ).rejects.toThrow(/own membership/);
    await expect(
      as(USER.outsider, (q) =>
        q(
          `INSERT INTO hospital_registration_requests (hospital_name, proposed_slug, proposed_code, official_contact_name, official_contact_email, status) VALUES ('X', 'xx-h', 'XX', 'Name', 'a@b.test', 'approved')`,
        ),
      ),
    ).rejects.toThrow(/permission denied/);
  });
  it("legacy global roles and new signups get no tenant access", async () => {
    expect(await count(USER.outsider, "nurses")).toBe(0); // holds legacy user_roles 'admin'
    expect(await count(19, "nurses")).toBe(0); // legacy supervisor of the unmapped nurse
    const signup = `INSERT INTO auth.users (id, email, email_confirmed_at) VALUES ('${U(77)}', 'new@example.test', now());`;
    const [roles, ctx] = await as(
      77,
      async (q) =>
        [
          await q("SELECT role FROM user_roles"),
          (await q("SELECT my_context() AS c"))[0].c as {
            memberships: unknown[];
            is_platform_admin: boolean;
          },
        ] as const,
      signup,
    );
    expect(roles).toEqual([]);
    expect(ctx.memberships).toEqual([]);
    expect(ctx.is_platform_admin).toBe(false);
  });
});

describe("18-19 invitations", () => {
  const invite = (email: string, role = "supervisor", extra = "") =>
    `SELECT token FROM create_invitation('${H.A}', '${email}', '${role}'${extra})`;
  it("18 only the intended, verified identity can accept", async () => {
    await expect(as(USER.aIcuSup, (q) => q(invite("someone@example.test")))).rejects.toThrow(
      /Not allowed to invite/,
    );
    await expect(as(USER.bAdmin, (q) => q(invite("someone@example.test")))).rejects.toThrow(
      /Not allowed to invite/,
    );
    await as(USER.aAdmin, async (q, switchTo) => {
      const [{ token }] = await q(invite("outsider@example.test"));
      await switchTo(USER.multi);
      await expect(q(`SELECT accept_invitation('${token}')`)).rejects.toThrow(
        /addressed to someone else/,
      );
    });
    await as(USER.aAdmin, async (q, switchTo) => {
      const [{ token }] = await q(invite("unverified@example.test"));
      await switchTo(USER.unverified);
      await expect(q(`SELECT accept_invitation('${token}')`)).rejects.toThrow(/Verify your email/);
    });
    await as(USER.aAdmin, async (q, switchTo) => {
      const [{ token }] = await q(invite("outsider@example.test"));
      await q("RESET ROLE");
      await q(
        "UPDATE invitations SET created_at = now() - interval '2 days', expires_at = now() - interval '1 second'",
      );
      await q("SET LOCAL ROLE authenticated");
      await switchTo(USER.outsider);
      await expect(q(`SELECT accept_invitation('${token}')`)).rejects.toThrow(/expired/);
    });
    await as(USER.aAdmin, async (q, switchTo) => {
      const [{ token }] = await q(invite("outsider@example.test"));
      const [{ id }] = await q("SELECT id FROM invitations ORDER BY created_at DESC LIMIT 1");
      await q(`SELECT revoke_invitation('${id}')`);
      await switchTo(USER.outsider);
      await expect(q(`SELECT accept_invitation('${token}')`)).rejects.toThrow(/invalid/);
    });
  });
  it("19 a token works once, is stored only as a hash, and grants exactly the invited role", async () => {
    await as(USER.aAdmin, async (q, switchTo) => {
      const [{ token }] = await q(invite("outsider@example.test", "nurse", `, '${D.A_ER}'`));
      expect(String(token)).toMatch(/^[0-9a-f]{64}$/);
      await switchTo(USER.outsider);
      await q(`SELECT accept_invitation('${token}')`);
      const ctx = (await q("SELECT my_context() AS c"))[0].c as {
        memberships: { role: string; departments: { code: string }[] }[];
      };
      expect(ctx.memberships.map((m) => [m.role, m.departments.map((d) => d.code)])).toEqual([
        ["nurse", ["ER"]],
      ]);
      await expect(q(`SELECT accept_invitation('${token}')`)).rejects.toThrow(/already used/);
    });
    await expect(as(USER.aAdmin, (q) => q("SELECT token_hash FROM invitations"))).rejects.toThrow(
      /permission denied/,
    );
    const leaked = await as("service", (q) =>
      q("SELECT count(*)::int c FROM audit_logs WHERE metadata::text ~* '(token|heart|email)'"),
    );
    expect(leaked).toEqual([{ c: 0 }]);
  });
});

describe("20 RPC and audit authorization", () => {
  it("privileged functions fail safely for unauthorized callers", async () => {
    await expect(as("anon", (q) => q("SELECT my_context()"))).rejects.toThrow(/permission denied/);
    await expect(
      as("anon", (q) => q(`SELECT authorize_nurse_action('${N(4)}', 'nurse.view_summary')`)),
    ).rejects.toThrow(/permission denied/);
    await expect(as(USER.aAdmin, (q) => q("SELECT sanitize_audit_metadata('{}')"))).rejects.toThrow(
      /permission denied/,
    );
    await expect(
      as(USER.aAdmin, (q) => q("SELECT * FROM legacy_unmapped_summary()")),
    ).rejects.toThrow(/Platform administrator/);
    await expect(
      as(USER.aAdmin, (q) => q(`SELECT map_legacy_nurse('${N(99)}', '${H.A}')`)),
    ).rejects.toThrow(/Platform administrator/);
    expect(
      await as(USER.aIcuSup, (q) =>
        q(`SELECT authorize_nurse_action('${N(9)}', 'nurse.view_profile') AS ok`),
      ),
    ).toEqual([{ ok: false }]);
    expect(
      await as(USER.aIcuSup, (q) => q(`SELECT * FROM profile_names(ARRAY['${U(7)}']::uuid[])`)),
    ).toEqual([]);
    expect(await as(USER.aIcuSup, (q) => q("SELECT * FROM list_supervisors()"))).toEqual([]);
    await expect(
      as(USER.aAdmin, (q) =>
        q("INSERT INTO audit_logs (action, resource_type) VALUES ('fake', 'x')"),
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      as("service", (q) => q("UPDATE audit_logs SET action = 'edited'")),
    ).rejects.toThrow(/append-only/);
    await expect(as("service", (q) => q("DELETE FROM audit_logs"))).rejects.toThrow(
      /permission denied|append-only/,
    );
    await expect(
      as(USER.aAdmin, (q) =>
        q(`SELECT review_hospital_registration(gen_random_uuid(), true, 'x')`),
      ),
    ).rejects.toThrow(/Platform administrator/);
  });
  it("legacy records stay quarantined until a platform admin maps them", async () => {
    expect(await count("service", "nurses", "hospital_id IS NULL")).toBe(1);
    await expect(
      as("service", (q) => q(`UPDATE nurses SET full_name = 'x' WHERE id = '${N(99)}'`)),
    ).rejects.toThrow(/nurses_hospital_required/);
    expect(
      await as(USER.platform, (q) =>
        q(
          "SELECT resource_type, unmapped_count::int AS n FROM legacy_unmapped_summary() ORDER BY 1",
        ),
      ),
    ).toEqual([
      { resource_type: "manual_actions", n: 0 },
      { resource_type: "nurses", n: 1 },
      { resource_type: "predictions", n: 1 },
      { resource_type: "sensor_readings", n: 1 },
    ]);
    // Hospital-scoped uniqueness is checked during mapping (N-001 already exists in A).
    await expect(
      as(USER.platform, (q) => q(`SELECT map_legacy_nurse('${N(99)}', '${H.A}', '${D.A_ICU}')`)),
    ).rejects.toThrow(/nurses_hospital_code_key/);
    const C = "10000000-0000-4000-8000-00000000000c";
    const setup = `INSERT INTO hospitals (id, slug, name, code, status) VALUES ('${C}', 'hospital-c', 'Synthetic Hospital C', 'HOSP-C', 'active');
      INSERT INTO hospital_memberships (hospital_id, user_id, role) VALUES ('${C}', '${U(16)}', 'hospital_admin');`;
    await as(
      USER.platform,
      async (q, switchTo) => {
        await q(`SELECT map_legacy_nurse('${N(99)}', '${C}', NULL)`);
        await switchTo(USER.outsider);
        expect(ids(await q("SELECT id FROM nurses"))).toEqual([N(99)]);
        expect(await q("SELECT count(*)::int c FROM sensor_readings")).toEqual([{ c: 0 }]);
        expect(await q("SELECT count(*)::int c FROM predictions")).toEqual([{ c: 0 }]); // no consent on record
      },
      setup,
    );
  });
  it("registration approval is a platform-admin operation that creates an admin membership", async () => {
    await as(USER.outsider, async (q, switchTo) => {
      const [{ id }] = await q(
        `INSERT INTO hospital_registration_requests (hospital_name, proposed_slug, proposed_code, official_contact_name, official_contact_email) VALUES ('New Hospital', 'new-hospital', 'NEWH', 'Contact', 'contact@example.test') RETURNING id`,
      );
      await switchTo(USER.platform);
      const [{ review_hospital_registration: hid }] = await q(
        `SELECT review_hospital_registration('${id}', true, 'verified')`,
      );
      await switchTo(USER.outsider);
      expect(await q(`SELECT is_hospital_admin('${hid}') AS ok`)).toEqual([{ ok: true }]);
    });
    const insertRequest = `INSERT INTO hospital_registration_requests (hospital_name, proposed_slug, proposed_code, official_contact_name, official_contact_email) VALUES ('Own', 'own-hosp', 'OWN', 'Contact', 'c@example.test') RETURNING id`;
    await expect(
      as(USER.outsider, async (q) =>
        q(`SELECT review_hospital_registration('${(await q(insertRequest))[0].id}', true, 'self')`),
      ),
    ).rejects.toThrow(/Platform administrator/);
    await expect(
      as(USER.platform, async (q) =>
        q(`SELECT review_hospital_registration('${(await q(insertRequest))[0].id}', true, 'self')`),
      ),
    ).rejects.toThrow(/own request/);
    await expect(
      as(USER.unverified, (q) =>
        q(
          `INSERT INTO hospital_registration_requests (hospital_name, proposed_slug, proposed_code, official_contact_name, official_contact_email) VALUES ('U', 'u-hosp', 'UH', 'Contact', 'c@example.test')`,
        ),
      ),
    ).rejects.toThrow(/row-level security/);
  });
});

describe("21 demo and production separation", () => {
  it("anonymous (demo visitor) sessions have no database access at all", async () => {
    for (const t of [
      "nurses",
      "predictions",
      "sensor_readings",
      "manual_actions",
      "hospitals",
      "hospital_memberships",
      "profiles",
      "audit_logs",
    ]) {
      await expect(as("anon", (q) => q(`SELECT 1 FROM public.${t} LIMIT 1`))).rejects.toThrow(
        /permission denied/,
      );
    }
  });
  it("the client-side demo identity is not a valid database identity", async () => {
    await db.exec("BEGIN");
    try {
      await db.exec("SET LOCAL ROLE authenticated");
      await db.query("SELECT set_config('request.jwt.claim.sub', 'demo-supervisor-01', true)");
      await expect(db.query("SELECT count(*) FROM nurses")).rejects.toThrow(/uuid/);
    } finally {
      await db.exec("ROLLBACK");
    }
  });
});

describe("24 nurse notifications and push devices", () => {
  const send = (nurse: string, subject = "Check-in") =>
    `SELECT send_nurse_notification('${nurse}', 'check_in', 'urgent', '${subject}', 'Are you okay?', true) AS id`;
  const TOKEN = "fcmTokenAbc123:APA91b_example-device-token";

  it("only a current supervisor or admin of the nurse can send", async () => {
    await as(USER.aIcuSup, async (q, switchTo) => {
      const [{ id }] = await q(send(N(4)));
      await switchTo(USER.aNurse1);
      expect(ids(await q("SELECT id FROM nurse_notifications"))).toEqual([id]);
      await switchTo(USER.aNurse2);
      expect(await q("SELECT id FROM nurse_notifications")).toEqual([]);
      await switchTo(USER.bAdmin);
      expect(await q("SELECT id FROM nurse_notifications")).toEqual([]);
    });
    for (const actor of [USER.aErSup, USER.expired, USER.bAdmin, USER.aNurse2, USER.selfHandover]) {
      await expect(as(actor, (q) => q(send(N(4))))).rejects.toThrow(/Not allowed to message/);
    }
    await expect(as("anon", (q) => q(send(N(4))))).rejects.toThrow(/permission denied/);
    await expect(
      as(USER.aIcuSup, (q) =>
        q(
          `INSERT INTO nurse_notifications (nurse_id, sender_id, category, subject, message) VALUES ('${N(4)}', '${U(2)}', 'check_in', 's', 'm')`,
        ),
      ),
    ).rejects.toThrow(/permission denied/);
    // Operational messages do not depend on physiological consent.
    expect(await as(USER.aIcuSup, (q) => q(send(N(5))))).toHaveLength(1);
  });

  it("only the nurse can answer, exactly once", async () => {
    await as(USER.aIcuSup, async (q, switchTo) => {
      const [{ id }] = await q(send(N(4)));
      await fails(q, `SELECT respond_to_notification('${id}', 'accepted')`, /not found/);
    });
    await as(USER.aIcuSup, async (q, switchTo) => {
      const [{ id }] = await q(send(N(4)));
      await switchTo(USER.aNurse1);
      await q(`SELECT respond_to_notification('${id}', 'accepted')`);
      expect(
        await q(
          `SELECT response, read_at IS NOT NULL AS read FROM nurse_notifications WHERE id = '${id}'`,
        ),
      ).toEqual([{ response: "accepted", read: true }]);
      await expect(q(`SELECT respond_to_notification('${id}', 'declined')`)).rejects.toThrow(
        /already answered/,
      );
    });
  });

  it("push tokens are private and resolved only server-side for the sender's own message", async () => {
    await as(USER.aNurse1, async (q, switchTo) => {
      await q(`SELECT register_push_device('${TOKEN}', 'android')`);
      await fails(q, "SELECT push_token FROM push_devices", /permission denied/);
      expect(await q("SELECT platform FROM push_devices")).toEqual([{ platform: "android" }]);
      await switchTo(USER.aIcuSup);
      expect(await q("SELECT id FROM push_devices")).toEqual([]);
      const [{ id }] = await q(send(N(4)));
      await fails(
        q,
        `SELECT * FROM notification_push_targets('${id}', '${U(2)}')`,
        /permission denied/,
      );
      await q("RESET ROLE");
      await q("SET LOCAL ROLE service_role");
      expect(
        await q(`SELECT push_token, priority FROM notification_push_targets('${id}', '${U(2)}')`),
      ).toEqual([{ push_token: TOKEN, priority: "urgent" }]);
      expect(await q(`SELECT * FROM notification_push_targets('${id}', '${U(3)}')`)).toEqual([]);
    });
    await expect(
      as(USER.aNurse1, (q) => q("SELECT register_push_device('not-a-token', 'android')")),
    ).rejects.toThrow(/check constraint/);
  });

  it("message text never reaches the audit log", async () => {
    const leaked = await as(USER.aIcuSup, async (q) => {
      await q(send(N(4), "SecretSubject"));
      await q("RESET ROLE");
      return q(
        "SELECT count(*)::int c FROM audit_logs WHERE metadata::text ~ '(SecretSubject|Are you okay)'",
      );
    });
    expect(leaked).toEqual([{ c: 0 }]);
  });
});


describe("approved support interventions", () => {
  const requestId = "90000000-0000-4000-8000-000000000001";
  const approve = (nurse = N(4), prediction = "NULL", note = "Please discuss a supported break.") =>
    `SELECT approve_support_intervention('${requestId}', '${nurse}', ${prediction}, 'recommend_rest', '${note}') AS id`;

  it("atomically records support and one inbox message, safely replaying approval", async () => {
    await as(USER.aIcuSup, async (q, switchTo) => {
      const first = await q(approve());
      expect(await q(approve())).toEqual(first);
      expect(await q(`SELECT count(*)::int c FROM manual_actions WHERE intervention_request_id = '${requestId}'`)).toEqual([{ c: 1 }]);
      expect(await q(`SELECT count(*)::int c FROM nurse_notifications WHERE id = '${first[0].id}'`)).toEqual([{ c: 1 }]);
      await fails(q, approve(N(4), "NULL", "Different instruction"), /different support details/);
      await switchTo(USER.aNurse1);
      await q(`SELECT respond_to_notification('${first[0].id}', 'acknowledged')`);
      await switchTo(USER.aIcuSup);
      expect(await q(`SELECT response FROM nurse_notifications WHERE id = '${first[0].id}'`)).toEqual([{ response: "acknowledged" }]);
    });
  });

  it("rejects cross-hospital, nurse and unauthorized department callers", async () => {
    for (const actor of [USER.bAdmin, USER.aNurse1, USER.aErSup]) {
      await expect(as(actor, (q) => q(approve()))).rejects.toThrow(/Not allowed/);
    }
    await expect(as("anon", (q) => q(approve()))).rejects.toThrow(/permission denied/);
  });

  it("rejects a stale prediction and another nurse's prediction", async () => {
    await expect(as(USER.aIcuSup, (q) => q(approve(N(4), `'${P(4)}'`)),
      `UPDATE predictions SET created_at = now() - interval '10 minutes' WHERE id = '${P(4)}'`)).rejects.toThrow(/stale/);
    await expect(as(USER.aIcuSup, (q) => q(approve(N(4), `'${P(9)}'`)))).rejects.toThrow(/stale/);
  });

  it("preserves manual inserts but rejects forged intervention links", async () => {
    await as(USER.aIcuSup, async (q) => {
      await q(`INSERT INTO manual_actions(nurse_id, action_type, created_by, note) VALUES ('${N(4)}', 'checked', '${U(2)}', 'Manual check-in')`);
      const [{ id }] = await q(approve());
      await fails(q, `INSERT INTO manual_actions(nurse_id, action_type, created_by, intervention_request_id, notification_id) VALUES ('${N(4)}', 'checked', '${U(2)}', '${U(99)}', '${id}')`, /permission denied/);
    });
  });

  it("rechecks consent on replay rather than returning a revoked result", async () => {
    await as(USER.aIcuSup, async (q, switchTo) => {
      await q(approve());
      await switchTo(USER.aNurse1);
      await q(`SELECT revoke_consent('${N(4)}', 'wellbeing_summary_sharing')`);
      await switchTo(USER.aIcuSup);
      await fails(q, approve(), /Not allowed/);
    });
  });

  it("rolls back the inbox message when action insertion fails", async () => {
    await as(USER.aIcuSup, async (q) => {
      const before = await q("SELECT count(*)::int c FROM nurse_notifications");
      await fails(q, approve(), /test action failure/);
      expect(await q("SELECT count(*)::int c FROM nurse_notifications")).toEqual(before);
    }, `CREATE FUNCTION public.test_reject_action() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test action failure'; END $$;
        CREATE TRIGGER test_reject_action BEFORE INSERT ON public.manual_actions FOR EACH ROW EXECUTE FUNCTION public.test_reject_action();`);
  });

  it("keeps the action-notification link inside the same nurse and hospital", async () => {
    await as(USER.aIcuSup, async (q) => {
      const [{ id }] = await q(approve());
      await q("RESET ROLE");
      await q("SET LOCAL ROLE service_role");
      await fails(q, `INSERT INTO manual_actions(nurse_id, action_type, created_by, intervention_request_id, notification_id) VALUES ('${N(9)}', 'checked', '${U(2)}', '${U(99)}', '${id}')`, /foreign key/);
    });
  });

  it("rejects invalid predictions without creating either record", async () => {
    await as(USER.aIcuSup, async (q) => {
      await fails(q, approve(N(4), `'${P(999)}'`), /stale, superseded or unavailable/);
      expect(await q(`SELECT count(*)::int c FROM manual_actions WHERE intervention_request_id = '${requestId}'`)).toEqual([{ c: 0 }]);
    });
  });
});

describe("25 simulated bands only in test hospitals", () => {
  const SANDBOX_A = `UPDATE public.hospitals SET is_simulation_sandbox = true WHERE id = '${H.A}';`;
  const link = (nurse: string, code = "N-001") => `SELECT set_simulated_band_link('${nurse}', '${code}')`;

  it("real hospitals cannot receive simulated bands, and tenants cannot mark themselves as test", async () => {
    await expect(as(USER.aIcuSup, (q) => q(link(N(4))))).rejects.toThrow(/Not allowed/);
    await expect(
      as("service", (q) => q(`INSERT INTO simulated_band_links (hospital_id, band_code, nurse_id, created_by) VALUES ('${H.A}', 'N-001', '${N(4)}', '${U(2)}')`)),
    ).rejects.toThrow(/only allowed in a test hospital/);
    await expect(
      as(USER.aAdmin, (q) => q(`UPDATE public.hospitals SET is_simulation_sandbox = true WHERE id = '${H.A}'`)),
    ).rejects.toThrow(/permission denied/);
    expect(await as(USER.aIcuSup, (q) => q(`SELECT hospital_simulation_enabled('${H.A}') AS on`))).toEqual([{ on: false }]);
  });

  it("supervisors link their own consented test nurses; other hospitals and roles see nothing", async () => {
    await as(USER.aIcuSup, async (q, switchTo) => {
      expect(await q(`SELECT hospital_simulation_enabled('${H.A}') AS on`)).toEqual([{ on: true }]);
      await q(link(N(4)));
      expect(ids(await q("SELECT nurse_id FROM simulated_band_links"), "nurse_id")).toEqual([N(4)]);
      expect((await q(`SELECT band_code, nurse_id FROM simulated_band_roster('${H.A}')`))).toEqual([{ band_code: "N-001", nurse_id: N(4) }]);
      await switchTo(USER.aNurse1); // the nurse herself
      expect(await q("SELECT band_code FROM simulated_band_links")).toEqual([{ band_code: "N-001" }]);
      await switchTo(USER.bAdmin);
      expect(await q("SELECT * FROM simulated_band_links")).toEqual([]);
      expect(await q(`SELECT * FROM simulated_band_roster('${H.A}')`)).toEqual([]);
      expect(await q(`SELECT hospital_simulation_enabled('${H.A}') AS on`)).toEqual([{ on: false }]);
      await switchTo(USER.aIcuSup);
      await q(`SELECT set_simulated_band_link('${N(4)}', NULL)`);
      expect(await q("SELECT * FROM simulated_band_links")).toEqual([]);
    }, SANDBOX_A);
    for (const actor of [USER.aNurse1, USER.bAdmin, USER.aErSup]) {
      await expect(as(actor, (q) => q(link(N(4))), SANDBOX_A)).rejects.toThrow(/Not allowed/);
    }
    await expect(as("anon", (q) => q(link(N(4))), SANDBOX_A)).rejects.toThrow(/permission denied/);
    await expect(
      as(USER.aIcuSup, (q) => q(`INSERT INTO simulated_band_links (hospital_id, band_code, nurse_id) VALUES ('${H.A}', 'N-002', '${N(4)}')`), SANDBOX_A),
    ).rejects.toThrow(/permission denied/);
  });
});
