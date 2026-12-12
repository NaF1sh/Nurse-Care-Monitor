# Support workflow verification — 2026-12-11

## Completed locally

Command:

```powershell
npm.cmd test -- src/test/db/multi-tenant-rls.test.ts src/test/request-approval.test.tsx src/test/action-form.test.tsx src/test/pending-operations.test.ts
```

Result: **4 files, 53 tests passed**.

The database harness created a fresh embedded PostgreSQL 17 database using
PGlite, loaded the Supabase test shim, applied migrations 0000, 0001 and 0002,
loaded isolated fixtures, and applied the current 0008 support-intervention SQL.
This validates the support workflow's required schema, not the full migration
sequence (0003–0007 are outside this harness).

Verified database behavior includes:

- Replaying the same approval returns the same notification, with one action and one inbox message.
- Reusing an approval ID with different details fails.
- Anonymous, cross-hospital and unauthorized department requests fail.
- Revoked consent is rechecked on replay.
- Ordinary manual inserts work; forged intervention links fail.
- A failed action insert rolls back the inbox message.
- Invalid or stale predictions cannot create an approval.

Component/storage checks cover uncertain outcomes across remounts, retained
request IDs, storage failures, immediate duplicate clicks, and stale
reconciliation confirmations. Two added regressions verify confirmation reset
after a storage event and receipt preservation before that event arrives.
These run in jsdom with mocked Web Locks; they do not establish real-browser
cross-tab locking behavior.

## Blocked verification

- **Real two-tab browser test:** computer-use inventory returned no browsers;
  the browser access host was unavailable. No browser workflow was exercised.
- **Hosted staging migration:** no `LOVABLE_DB_MIGRATION_URL` or other identified
  staging database connection was configured. No hosted schema was modified.
  A service-role API key is not a SQL migration connection and does not establish
  that its project is disposable staging.
- **Migration runner:** `drizzle/migrations/meta/_journal.json` lists only 0000,
  0001 and 0002. `drizzle-kit migrate` alone will not apply 0008. Before a hosted
  run, inspect the target's applied schema and choose an explicit reviewed SQL
  application or reconcile the journal. Do not blindly register/reapply earlier
  SQL files against an existing database.

## Remaining staging/browser checks

1. Restore browser automation access and identify a staging project with test
   supervisor/nurse accounts and no real notification recipients.
2. Back up the staging target, compare its schema with 0008, and apply the
   migration transactionally if it has not already been applied. If an earlier
   version was applied, use a forward migration for the additional safeguards.
3. Open the staging request page in two tabs under the same supervisor/hospital.
   Send one test request, interrupt the response, then reload. Verify neither tab
   automatically resends and history contains only the intended notification.
4. Reconcile the outcome. Change the pending marker through the other tab's
   workflow and verify the previous confirmation cannot clear the new request.
5. Retry an uncertain support approval and verify one action and one notification
   remain; acknowledge as the test nurse and confirm the supervisor sees it.

No deployment or production database changes were performed.

## Recovery verification — 2026-12-12

After the interrupted session, the existing uncommitted implementation and tests
were recovered from disk. Fresh local checks completed successfully:

- Targeted support workflow suite: **4 files, 53 tests passed**.
- Full suite (`npm.cmd test`): **25 files, 192 tests passed**.
- TypeScript (`npx.cmd tsc --noEmit`): passed.
- Production build (`npm.cmd run build`): passed. Existing warnings include
  deprecated TanStack `inputValidator()` calls and the Vite tsconfig-paths plugin.
- `git diff --check`: passed, with Git line-ending conversion warnings only.

Browser discovery was retried: no apps or browsers were available; the native
pipe and browser access host were unavailable. Real two-tab behavior remains
unverified. Neither the process environment nor the inspected local environment
files provides `LOVABLE_DB_MIGRATION_URL`. Test-account variables exist, but they
do not identify a disposable staging database or authorize contacting recipients.
The migration journal still registers only 0000–0002.

No application code was changed during this recovery verification, and no
deployment, hosted migration or notification send was performed. The next step
requires restored browser access and an identified staging target; the remaining
staging/browser checklist above still applies.

## Authorized test target preflight — 2026-12-12

The user identified `nursecare-test` and explicitly designated
`supervisor@demo.nursecare.test` and `nurse@demo.nursecare.test` as test accounts.
The demo guide, `.env.test.local` and `mobile/config/test.json` were checked.
Website/server/mobile URLs and the website/server project IDs consistently
reference `eouhtfpaijseeloqhfyg`; the configured account emails match. The default
`.env` also references this project, so environment names alone are insufficient
to distinguish targets.

The GET-only preflight (`node scripts/verify-test-environment.mjs`) reached the
configured Auth settings endpoint with HTTP 200 using the existing public key.
No management API/dashboard project-name check was available; the name-to-ref
mapping is supported by the local guide/configuration, not independently verified
against management metadata. The service-role key is empty, so privileged
account/schema inspection was skipped. No SQL connection is configured in
`.env.test.local` or the process environment.

Migration 0008 was not applied, and no logins, notifications, record writes or
resets were performed. To continue, configure `LOVABLE_DB_MIGRATION_URL` privately
with the test project's PostgreSQL URI and database password as described in
`docs/hackathon-mobile-demo.md`. Verify the dashboard reference/name and inspect
the connected SQL schema before any write. Production is not a fallback.

## Installed migration and hosted integration — 2026-12-12

The user applied the current 0008 SQL transaction in the test project's SQL
Editor and reported success. Native browser inspection then independently
confirmed the dashboard project name `nursecare-test`, URL reference
`eouhtfpaijseeloqhfyg`, and the returned approval function signature. This
supersedes the earlier project-identity and missing-migration blockers.

The hosted API integration script was run with the two authorized test accounts:

```powershell
node scripts/verify-support-staging.mjs --write-test-record
```

Passed: both account identities, active memberships in `demo-general`, nurse
ownership, support linkage columns, approval creation, replay returning the same
notification, exactly one linked action and one matching nurse inbox message,
nurse acknowledgement, and supervisor visibility of that acknowledgement.

One clearly labelled test approval and its acknowledged inbox message were
retained. Existing records were not reset, removed or changed. The script saves
an opaque receipt in git-ignored `validation/support-staging.local` before its
first write and reuses that request ID on rerun. It never uses a service-role key
or calls push delivery. Credentials and raw API responses were not printed.

This verifies the hosted API workflow, not website rendering, actual two-tab
Web Locks, or phone push delivery. Browser extension access remains unavailable;
native Chrome access now works. Full local suite/build/type checks remain as
recorded above; application source has not changed since those successful checks.
