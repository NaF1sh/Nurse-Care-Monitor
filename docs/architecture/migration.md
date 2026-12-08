# Migration 0001: apply, legacy mapping, testing

> Do **not** run any of this against production until the checklist below has been reviewed. Nothing here has been applied to a hosted database.

## Migration ordering

1. `0000_nurse_stress_schema.sql` (already applied in the existing project).
2. `0001_multi_hospital_foundation.sql`. It was generated as a custom drizzle migration (`drizzle-kit generate --custom`), so `meta/_journal.json` and `meta/0001_snapshot.json` are drizzle-generated. 0000 is unchanged.

Inside 0001, in order:
1. Enums and utility functions.
2. New tables.
3. Ownership columns and composite keys on existing tables. Checks are added `NOT VALID`, so existing rows are not rewritten.
4. Consent, policies and audit tables.
5. Helper functions and the adapted legacy functions.
6. Triggers.
7. RPCs.
8. Grants (including resetting the over-broad default grants on the 0000 tables).
9. RLS policies.
10. Function `EXECUTE` rights.

drizzle runs the whole migration in one transaction, so it either applies fully or not at all.

## Applying (staging first)

1. Back up: take a Supabase backup or `pg_dump` of the target project.
2. Apply to a **staging/branch** database:
   ```powershell
   $env:LOVABLE_DB_MIGRATION_URL = "<staging connection string>"; npx drizzle-kit migrate
   ```
3. Regenerate `src/integrations/supabase/types.ts` (Lovable/Supabase type generation). Then `src/lib/rpc.ts` calls can move to typed `supabase.rpc`.
4. Grant the first platform admin manually:
   ```sql
   INSERT INTO public.platform_admins (user_id) VALUES ('<uuid>');
   ```
5. Create hospitals by approving registration requests (`review_hospital_registration`), then invite staff (`create_invitation` → `accept_invitation`).
6. Run the legacy mapping below. Then verify in the UI with a supervisor, an admin and a nurse account.

## Effect on existing users (expected)

- Existing signed-in users have no membership. They see the **onboarding** panel instead of data until they are invited.
- The legacy `user_roles.admin` grants nothing in the new model. Re-grant as a hospital admin by invitation, or as a platform admin manually.

## Legacy record mapping (quarantine)

- Existing `nurses`, `sensor_readings`, `predictions` and `manual_actions` keep `hospital_id = NULL`. **No tenant policy exposes them.** A `CHECK (hospital_id IS NOT NULL) NOT VALID` means:
  - existing rows are untouched;
  - any update to an unmapped row fails (quarantine);
  - any new row must have an owner.
- Inventory, as a platform admin:
  ```sql
  SELECT * FROM legacy_unmapped_summary();
  ```
- For each nurse, after an administrator confirms which hospital owns them:
  ```sql
  SELECT map_legacy_nurse('<nurse uuid>', '<hospital uuid>', '<department uuid or NULL>');
  ```
  This moves the nurse and their readings, predictions and actions together. It clears the global legacy `supervisor_id`, and the audit log records it. Code clashes inside the target hospital are rejected (`nurses_hospital_code_key`).
- Mapped legacy nurses have no consent records. Their summaries stay hidden from supervisors, and new collection stays blocked, until the nurse grants consent.
- After every row is mapped, run a follow-up migration:
  ```sql
  ALTER TABLE public.nurses VALIDATE CONSTRAINT nurses_hospital_required;
  ```
  Then do the same for `sensor_readings_hospital_required`, `predictions_hospital_required` and `manual_actions_hospital_required`. Optionally switch the columns to `SET NOT NULL`.

## Recovery

- **Failure during apply:** the transaction rolls back automatically; nothing changes.
- **Rollback after apply:** restore the backup taken in step 1. There is deliberately no destructive down-migration, because dropping the new tables would discard memberships, consent and audit history.
- **Website without the migration:** the app detects the missing `my_context` RPC and runs in `legacy` mode.

## Running the security tests

```powershell
npx vitest run src/test/db
```

The tests run in an embedded PostgreSQL 17 (`@electric-sql/pglite`, dev dependency) with no network and no Docker. The steps are:
1. Load `supabase/tests/supabase-shim.sql` (auth schema, API roles, Supabase default grants).
2. Apply `0000`.
3. Load `supabase/tests/legacy-seed.sql`.
4. Apply `0001`.
5. Load `supabase/tests/multi-tenant-fixtures.sql`.
6. Run each case as `anon`, `authenticated` (with a JWT `sub`) or `service_role`, inside a transaction that is rolled back.

**Never** load the shim or the fixtures into a real project.

Full suite: `npm test`. Typecheck: `npx tsc --noEmit`. Build: `npm run build`.
