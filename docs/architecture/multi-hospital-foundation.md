# Multi-Hospital Foundation (Phase 1)

Status: implemented on `feature/multi-hospital-foundation`. **Not applied to any hosted database and not deployed.**
Migration: `drizzle/migrations/0001_multi_hospital_foundation.sql`. Tests: `src/test/db/multi-tenant-rls.test.ts`.
Operational steps: [migration.md](./migration.md).

## 1. Audit of the pre-existing implementation

| Area | Finding before this phase |
| --- | --- |
| Tenancy | None. Single global data set; no hospital, department or shift concept. |
| Roles | Global `app_role` (`admin`, `supervisor`) in `user_roles`. `handle_new_user` gave **every signup** `supervisor`. |
| Nurse access | `admin` saw all nurses; a supervisor saw nurses whose `supervisor_id` was them. |
| Raw readings | Visible to anyone who could see the nurse (`can_access_nurse`). |
| `profile_names` | Any signed-in user could resolve any user's name by id. |
| `list_supervisors` | Returned every user with the legacy role, which was everyone. |
| Grants | Supabase default privileges had also granted `INSERT/DELETE/TRUNCATE` to `authenticated` (and all to `anon`) on the 0000 tables. RLS blocked them, but the grants should not have existed. |
| Frontend | `queries.ts` replaced errors and empty results with fictional nurses, predictions, actions and supervisors, for signed-in users too. |
| Demo | Client-only `DEMO_USER` (`role: "admin"`) with no database session. Model subjects are per-browser suffixed IDs (`N-001-<random>`). |
| Baseline checks | `tsc`: 14 pre-existing errors (app-shell, queries, nurses.$id, dashboard, activity, support). Tests: 11 files / 65 passing. Build: passes. ESLint: Prettier reports CRLF/format errors across the repo; non-format findings are 7 pre-existing `react-refresh` warnings in `store.tsx`. |

## 2. Architecture decision record

**Decision:** a shared-schema, shared-database multi-tenant model. Every tenant-owned row carries `hospital_id`, and isolation is enforced in PostgreSQL by RLS, composite foreign keys and triggers. The application code is not the boundary.

**Alternatives considered:** schema-per-tenant or database-per-tenant (the schema-mapping options in *Multi-Tenant Databases for SaaS*). Rejected for this phase: they need per-tenant migrations and connection routing, which Lovable/Supabase does not support without extra paid infrastructure. Both are possible later for a hospital that needs physical isolation.

**Identity versus authorization** are kept separate:

1. Global identity: `auth.users` / `profiles`.
2. Hospital membership: `hospital_memberships`, one per user per hospital. A user can belong to several hospitals.
3. Organizational role: `hospital_memberships.role` (`hospital_admin`, `supervisor`, `nurse`). It is never stored on the profile.
4. Department assignment: `staff_assignments`, with a validity window. History is kept, and assignments can be revoked.
5. Shift assignment: `shift_assignments` (`primary`, `coverage`, or an approved `handover`).
6. Monitoring consent: `consent_records`, per purpose and versioned. Only the nurse can grant or withdraw it.
7. Data ownership: `hospital_id` on every tenant row. It cannot be changed once set.

Platform administrators (`platform_admins`) are separate from tenant roles. They approve hospitals, change hospital status and map legacy data. They get **no** access to nurses, readings or predictions. The legacy `user_roles.admin` grants no tenant access.

The model follows the shape of FHIR `PractitionerRole` (practitioner × organization × role × location/period), NIST SP 800-162 ABAC (subject, resource, action and environment attributes), and the idea in AC-ABAC that acute-care context (shift, handover) can grant temporary access. These are design references, not claims of compliance.

## 3. Entity relationships

```mermaid
erDiagram
  AUTH_USERS ||--o| PROFILES : has
  AUTH_USERS ||--o| PLATFORM_ADMINS : "may be"
  AUTH_USERS ||--o{ HOSPITAL_MEMBERSHIPS : holds
  AUTH_USERS ||--o{ HOSPITAL_REGISTRATION_REQUESTS : applies
  HOSPITALS ||--o{ HOSPITAL_MEMBERSHIPS : has
  HOSPITALS ||--o{ DEPARTMENTS : has
  DEPARTMENTS ||--o{ DEPARTMENTS : parent
  HOSPITAL_MEMBERSHIPS ||--o{ STAFF_ASSIGNMENTS : "assigned via"
  DEPARTMENTS ||--o{ STAFF_ASSIGNMENTS : staffs
  DEPARTMENTS ||--o{ SHIFTS : schedules
  SHIFTS ||--o{ SHIFT_ASSIGNMENTS : staffs
  HOSPITAL_MEMBERSHIPS ||--o{ SHIFT_ASSIGNMENTS : works
  HOSPITALS ||--o{ INVITATIONS : issues
  HOSPITALS ||--o{ HOSPITAL_POLICIES : versions
  HOSPITALS ||--o{ AUDIT_LOGS : records
  HOSPITALS ||--o{ NURSES : employs
  DEPARTMENTS ||--o{ NURSES : "works in"
  HOSPITAL_MEMBERSHIPS ||--o| NURSES : "nurse login"
  NURSES ||--o{ CONSENT_RECORDS : grants
  NURSES ||--o{ SENSOR_READINGS : "raw (nurse-only)"
  NURSES ||--o{ PREDICTIONS : "summary"
  NURSES ||--o{ MANUAL_ACTIONS : interventions
  PREDICTIONS ||--o{ MANUAL_ACTIONS : "based on"
```

Every arrow between tenant tables is a **composite** foreign key `(child_ref, hospital_id) → parent(id, hospital_id)`. A row in Hospital A therefore cannot reference a department, membership, nurse, shift or prediction in Hospital B, even when written by the service role.

## 4. Organizational hierarchy

`Platform` → `Hospital` (pending | active | suspended) → `Department` (optional parent department) → `Shift`.
People join a hospital through a `Membership`, attach to departments through `StaffAssignment`s, and attach to shifts through `ShiftAssignment`s.

## 5. Role and permission matrix

`✓` allowed, `C` allowed only with active consent (monitoring + summary sharing), `—` denied. All rows assume an active hospital and an active membership. A suspended hospital or a revoked or suspended membership denies everything.

| Action | Platform admin | Hospital admin | Supervisor (current dept assignment, current shift, or approved handover) | Supervisor (other dept / expired) | Nurse (self) | Anonymous / demo |
| --- | --- | --- | --- | --- | --- | --- |
| Approve hospital, set hospital status | ✓ | — | — | — | — | — |
| Map legacy records | ✓ | — | — | — | — | — |
| Edit hospital name, address, timezone | — | ✓ own | — | — | — | — |
| Departments, staff assignments, policies | — | ✓ own | read dept | — | read | — |
| Invite members, change roles, revoke | — | ✓ own (not self) | — | — | — | — |
| Create shifts and coverage/handover assignments | — | ✓ | ✓ own dept | — | — | — |
| View nurse profile | — | ✓ | ✓ | — | ✓ | — |
| View predictions (wellbeing summary) | — | C | C | — | ✓ | — |
| View raw sensor readings | — | — | — | — | ✓ | — |
| Record intervention (`manual_actions`) | — | — | C, nurse active | — | — | — |
| View intervention history | — | ✓ | ✓ | — | ✓ | — |
| Grant or withdraw consent | — | — | — | — | ✓ | — |
| Read audit log | ✓ | ✓ own | — | — | — | — |
| Write sensor readings or predictions | service role only, and only with active monitoring consent | | | | | |

## 6. Context-aware authorization rules

There is one policy decision point: `public.authorize_nurse_action(nurse_id, action)`. It is deny-by-default and evaluates only the attributes each action needs:

- `nurse.view_profile`: self, OR hospital admin, OR supervisor with a current department assignment or a current shift or approved handover in the nurse's department.
- `nurse.view_summary`: self, OR ((admin OR the supervisor context above) AND both consents active).
- `nurse.view_raw_readings`: self only.
- `nurse.record_action`: supervisor context AND consents AND nurse active.
- `nurse.view_actions`: self, admin, or current supervisor context. Expired assignments grant no historical access. A policy for historical access is a later phase.
- `nurse.manage`: hospital admin.

Hospital administration needs no consent. A nurse viewing their own data needs no supervisor assignment. A handover counts only if it was approved: `approved_by` is set by a trigger to the inserting admin or department supervisor, never to the recipient, and never by the service role. A shift grants access only between `starts_at` and `ends_at`.

Reusable helpers (all `SECURITY DEFINER`, `search_path = ''`, identity taken only from `auth.uid()`): `is_platform_admin`, `hospital_role_of`, `has_hospital_role`, `is_hospital_member`, `is_hospital_admin`, `supervises_department`, `has_current_shift_access`, `has_active_consent`, `is_nurse_self`.

Changes to legacy functions:

| Function | Change |
| --- | --- |
| `has_role` | Kept (legacy `user_roles` policy); no longer used for tenant data. |
| `can_access_nurse` | Now delegates to `authorize_nurse_action(..., 'nurse.view_profile')`. |
| `list_supervisors` | Returns only supervisors of hospitals the caller administers. Hospital-scoped `list_hospital_supervisors(hospital_id)` added. |
| `profile_names` | Returns only the caller's own name or names of people sharing a hospital with the caller. |
| `handle_new_user` | Creates a profile only, with no role. New users land in onboarding. |
| `validate_nurse_supervisor` | `supervisor_id` must be an active supervisor of the same hospital, and a linked membership must be a nurse membership. |
| `validate_manual_action` | Unchanged checks; the tenant relationship is also enforced by composite foreign keys. |

Integrity triggers apply to every writer, including the service role:
- `prevent_tenant_reassignment`: `hospital_id` cannot be changed once set.
- `set_tenant_from_nurse`: child rows inherit the nurse's hospital, and a mismatch is rejected.
- `require_monitoring_consent`: blocks new readings and predictions without consent.
- Assignment history is append-only.
- Policy validation.

## 7. Consent and retention

Consent is stored per purpose (`physiological_monitoring`, `wellbeing_summary_sharing`) and per version, with effective and revocation timestamps. At most one consent per purpose can be active. Only `grant_consent` and `revoke_consent` write consent records, and both require the caller to be the nurse.

When a nurse withdraws consent:
- **Future collection** is blocked: inserts into `sensor_readings` and `predictions` fail, including for the service role.
- **Future disclosure** to supervisors and admins is blocked: `view_summary` and `record_action` are denied.
- **Previously collected records** are kept, unchanged. They remain visible to the nurse and invisible to supervisors and admins until consent is granted again.
- Deletion follows the hospital's retention settings (`raw_reading_retention_days`, `summary_retention_days` in `hospital_policies`). The retention job that enforces deletion is **not implemented yet** (see limitations).

## 8. Hospital policies

`hospital_policies` is insert-only and versioned automatically (`version = max + 1`, under an advisory lock). Only whitelisted keys are accepted, and values are range-checked. `require_monitoring_consent`, `audit_logging` and `handover_requires_approval` may be stated but never set to `false`. Unknown keys, such as `disable_rls`, are rejected.

## 9. Audit

`audit_logs` is append-only:
- Browser roles have no INSERT, UPDATE or DELETE.
- A trigger rejects UPDATE, DELETE and TRUNCATE for everyone, including the service role.
- Entries are written by `audit_row_change()` triggers on membership, invitation, consent, assignment, shift, policy, hospital, registration, nurse and intervention tables.

Metadata contains only whitelisted columns, then passes a sanitizer that drops keys resembling tokens, hashes, emails, phone numbers, notes or physiological values. Hospital admins read their own hospital's log; platform admins read all of it.

## 10. Security threat model

| Threat | Mitigation | Test |
| --- | --- | --- |
| Cross-tenant read or write via the browser API | RLS on every tenant table; deny by default | 1–4 |
| Cross-tenant link (Hospital A row → Hospital B parent) | Composite foreign keys, tenant-derivation trigger | 5 |
| Moving a row to another hospital | Immutability trigger (applies to the service role too) | 3 |
| Self-promotion or self-enrollment | No direct writes to memberships, roles or platform admins; RPCs check an admin and refuse self-change | 17 |
| Invitation theft, replay or brute force | 244-bit CSPRNG token, only its SHA-256 stored, bound to the verified email, single-use conditional update, expiry ≤ 14 days, revocable; `token_hash` not selectable | 18–19 |
| Stale access after a role change | Every check reads current membership, assignment, shift, hospital status and consent at query time | 12, 14, 15 |
| Overreach by supervisors or admins into raw physiology | Raw readings are self-only; summaries need consent | 9, 16 |
| Overreach by platform admins | No tenant data policies for platform admins | 9 |
| Fabricated or edited audit entries | No grants plus an append-only trigger | 20 |
| Privileged RPC misuse | `EXECUTE` revoked from `PUBLIC` and `anon`; each RPC checks the caller | 20 |
| `search_path` hijacking | All definer functions use `search_path = ''` | (static) |
| Demo identity reaching the database | Demo is client-only with no session; `anon` has no grants; the demo id is not a UUID | 21 |
| Stale cache across workspaces | Query keys are prefixed with user, demo flag and hospital; caches are dropped on switch | 22 |

## 11. Demo mode and inference security

The demo is unchanged. Subject IDs, simulation transport, calibration, batch sequencing, response validation and timeout handling are untouched (`simulation.ts`, `simulation.functions.ts`). The existing suite passes. Demo identities never touch the database.

Remaining inference limitations (documented, not changed in this phase, so the demo keeps working):
- The per-browser demo subject suffix (`N-001-<10 random chars>`) is a bearer secret. It is not bound to a session. Anyone who learns a suffix can feed or reset that subject on the public Space.
- **Signed-in** callers may send any syntactically valid subject ID. `assertSubjectAllowed` does not check hospital membership. Before any real nurse is connected:
  - subject IDs must be derived server-side from an authorized `nurse_id`, for example a hospital-scoped opaque ID;
  - the server must check `authorize_nurse_action` (or a dedicated action) with the user's JWT;
  - real readings must never go to the public Hugging Face Space.
- The service role bypasses RLS. The triggers above still constrain what it can write, but any future service-role code must authorize the user first, by calling `authorize_nurse_action` with the user's token, before acting.

## 12. Frontend integration (minimal)

- `src/lib/org-context.ts`: parses `my_context()`, selects the active hospital, builds organization-scoped query keys.
- `src/lib/store.tsx`: exposes `org` (status, platform-admin flag, memberships, active hospital, active role, authorized departments) and `setActiveHospital`. In a hospital workspace, the displayed `user.role` comes from that hospital's membership.
- `src/lib/queries.ts`:
  - every key starts with `["org", userId, demo|status, hospitalId]`;
  - signed-in reads filter by `hospital_id`;
  - errors surface as errors;
  - fictional records appear **only in demo mode**.
- `src/components/app-shell.tsx`: shows the workspace name, a switcher when the user has more than one active workspace, and an onboarding/error panel instead of page content when no workspace is usable.
- **Gating:** if `my_context` does not exist (migration not applied), the status is `legacy`, and the app keeps the pre-existing single-tenant queries, without fictional fallbacks.

## 13. Remaining limitations

- Not applied to the Lovable/Supabase database; generated `src/integrations/supabase/types.ts` not regenerated. New RPCs are called through `src/lib/rpc.ts` until the types are regenerated.
- No admin UI yet for hospitals, departments, invitations, shifts or consent. These are RPC/SQL only in Phase 1.
- Denied attempts are not audited: they raise, and the transaction rolls back.
- No historical-access policy for former supervisors.
- No retention or deletion job.
- One role per user per hospital.
- `nurses.ward` (text) and `supervisor_id` remain as legacy display fields. Authorization uses `department_id` and assignments.
- Supervisors no longer see raw readings, so overview sparklines will be empty for real hospital supervisors (demo unchanged).
- Tests run on PGlite (PostgreSQL 17) with a Supabase shim, not a full Supabase stack. PostgREST, GoTrue and storage behaviour are not exercised.
- Lint: Prettier reports CRLF line-ending errors repo-wide, which predate this change.

## 14. Future integration points

Hospital admin UI on the existing RPCs; relief recommendations reading `shifts`/`shift_assignments` and `hospital_policies`; wearable ingestion via a server function that checks consent and `authorize_nurse_action`, then writes with the service role; retention jobs driven by `hospital_policies`; cross-hospital benchmarking only on aggregated, consented summaries.
