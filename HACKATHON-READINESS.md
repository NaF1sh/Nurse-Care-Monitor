# WeCare hackathon readiness

Sprint: 2026-12-11. Branch: `hackathon-readiness`, based on `feat/capacity-routing`.
No commits pushed, deployments performed, hosted migrations applied, credentials changed or model artifacts modified.

## Architecture and scope

React 19 + TanStack Start/Router, Vite/Nitro, existing design tokens and AppShell. Browser queries stay in `src/lib/queries.ts`; auth/organization context stays in `store.tsx`. Supabase RLS, hospital memberships, consent and authorization functions remain the security boundary. Drizzle SQL migrations describe the database. Gradio server transport and the existing scheduler remain unchanged. Gemini uses the existing demo-only read-only nurse tools and handbook RAG; MCP shares those tools. Flutter uses Supabase auth/RPCs and optional Firebase push.

This sprint implements a safe support-proposal loop, not automated clinical workload reassignment: review a nurse, explicitly approve a nurse-facing support note, atomically record the manual action and inbox notification, receive the nurse acknowledgement, and review recorded history. Supervisors still arrange actual coverage/rest and record follow-up manually. The new atomic option is inbox-only; the separate existing notification composer retains Firebase push.

## Baseline and findings

- Preserved all pre-existing untracked files: `.claude/`, `branding-source/`, `Nurse-App-Tester-Guide.pdf`, `NurseCare-Plan.md`, `SQA-REPORT.md`, `submission-drafts.md`, `validation/model-findings-note.html`. No tracked user edits were present.
- Baseline: 160 tests in 20 files passed; default production build passed; TypeScript failed with 14 existing errors. PowerShell execution policy required `npm.cmd`/`npx.cmd` instead of the `.ps1` shims.
- Baseline full lint was interrupted after several minutes scanning generated output. The final lint excludes only generated Vercel/TanStack/Wrangler/Flutter outputs; source rules are unchanged. Existing repository-wide formatting debt and explicit-any findings remain. No numerical baseline lint comparison is claimed.

| Priority | Confirmed finding | Result |
| --- | --- | --- |
| P0 | Request exceptions were called undelivered and automatic routing could contact another nurse while the first request remained answerable | Unknown outcomes pause routing; live timeouts require follow-up; late replies are recognized; each recipient requires explicit approval |
| P0 | Activity contained hard-coded strain/device events in live workspaces | Removed fabricated events; live history reads RLS-scoped notifications/actions; demo store lists are not exposed in live mode |
| P0 | Manual action recording and notification had no atomic support path | Optional migration 0008 + existing action form now create both in one transaction with retry deduplication |
| P0 | Existing TypeScript errors included missing demo reading temperature and invalid support timestamp | All 14 corrected without changing compiler strictness |
| P1 | Assistant treated old band results as current and counted records as minutes | Freshness filter, bounded fetch, explicit fictional fallback and record-count labels |
| P1 | Assistant malformed JSON/tool failures could escape handling | Graceful errors, grounded recommendation instructions, missing acknowledgement/qualification data explicitly unavailable |
| P1 | Deployment instructions recommended legacy self-promotion and claimed inference was unimplemented | Corrected membership provisioning and existing Gradio configuration |
| P1 | Live capacity/qualification/shift workload backend is absent; mobile token-refresh subscription lifecycle needs further testing | UI requires human verification; no automatic assignment was added; mobile lifecycle remains a follow-up |
| P2 | Broader visual polish | Deferred; existing design preserved |

## Implementation and reused functionality

- `approve_support_intervention` reuses `authorize_nurse_action`, `send_nurse_notification`, `manual_actions`, notification acknowledgements and tenant triggers. It requires authorization/consent, rejects missing/stale/superseded/wrong-subject predictions, validates note/type, and uses a per-supervisor request lock plus unique key. Changed payload reuse is rejected. A composite foreign key binds action and notification to the same nurse/hospital.
- Existing manual logging remains independent. New approval failure preserves the same request ID and original payload for safe retry; a missing migration returns the form to manual mode. Do not reload an uncertain approval and blindly create a new one: request IDs are held in component memory; reconcile with history first.
- Request recipient review is explicit. Pending/uncertain live requests cannot be replaced with a new request in that view. Request state itself is not durable across navigation/reload; the notification database is the authoritative record. Acceptance does not confirm travel, coverage or assignment transfer.
- History distinguishes stored/opened/responded timestamps and recorded actions. It does not infer actual device delivery, completed rest or causal recovery. It currently reads the most recent 50 notifications and 200 actions, not a complete analytics archive.
- Assistant and MCP remain demo-only/read-only. They cannot inspect real hospital workload, acknowledgements or interventions. No real hospital records were added to the LLM context. Handbook guidance is existing product guidance, not verified hospital policy.

## Database and environment

New migration: `drizzle/migrations/0008_support_interventions.sql`, dependent on 0000-0002. Nullable columns, indexes, a composite foreign key and one authorized RPC are additive. It was tested in PGlite only, not applied remotely. Like the existing later standalone SQL migrations, it is not added to the Drizzle journal: review/apply the SQL explicitly in an isolated test project first. Existing manual actions work without it. Regenerate database types only after applying the approved schema.

Existing variables: public `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_SUPABASE_PROJECT_ID`; server `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`; optional `GRADIO_SPACE_URL`, `HF_API_TOKEN`, `GRADIO_REQUEST_TIMEOUT_MS`; `GEMINI_API_KEY`, optional `GEMINI_MODEL`; `FIREBASE_SERVICE_ACCOUNT_JSON`; scheduler `LOVABLE_CRON_SECRET`. Never put server credentials in `VITE_` variables. Mobile requires its public configuration and optional `android/app/google-services.json`.

No dependency upgrades were made. Before a later approved deployment, upgrading the installed Vercel CLI from 54.10.0 is recommended (`npm i -g vercel@latest`); this sprint did not change the CLI or project dependencies.

## Verification

Local logs are in ignored `validation/hackathon/*.log` (not committed).

| Check | Baseline | Final |
| --- | --- | --- |
| `npm.cmd test` | 160 passed / 20 files | 176 passed / 24 files |
| `npx.cmd tsc --noEmit` | 14 errors | Passed |
| `npm.cmd run build` | Passed | Passed |
| `NITRO_PRESET=vercel npm.cmd run build` | Not run | Passed locally, no deployment |
| `npm.cmd run lint` | Interrupted scanning generated output | Fails on source formatting debt and existing explicit-any rules; see final log |
| `npm.cmd run mcp:test` | Not run | Passed, four read-only demo tools |
| Flutter analyze | Not run | No issues |
| Flutter test | Not run | 4 passed |

Focused regressions cover manual workflow independence, explicit recipient approval, duplicate request IDs, cross-hospital access, wrong/stale predictions, nurse acknowledgement, uncertain delivery, late response, stale/fallback AI context, sample-count provenance and provider failures. Existing simulation/showcase/alert/tenant tests remain passing. New component tests required a ResizeObserver test stub because jsdom has no layout observer; assertions were retained.

MCP initially failed in the sandbox (`uv_os_get_passwd ENOMEM`); approved execution outside it passed. The Vercel-target build initially hit sandbox `EPERM readlink C:\Users\thund`; approved local execution passed. Flutter used `S:/flutter/bin/flutter.bat` because it was not on PATH; approved SDK cache access was required.

## Remaining blockers and unverified integrations

- Hosted migration/schema state, actual LLM/RAG replies, current Hugging Face health/results, scheduler concurrency in production, Firebase submission and physical-device delivery were not exercised. Unit/MCP success is not proof of those integrations.
- No authenticated browser-to-phone end-to-end run or visual browser review was performed. Flutter analysis and four existing tests do not verify push delivery, refresh tokens, offline response retries or terminated-app notification opening.
- No new short scripted recovery engine was added. Existing fictional capacity/request workflows provide a quick demonstration, while real Gradio showcase calibration remains model-driven and may exceed judging time. Do not use shared demo stress/rest controls to disrupt another presenter.
- Real workload redistribution, qualifications and completion of rest lack a shared production persistence model. No clinical assignments are transferred by the new approval RPC. No causal recovery, diagnostic accuracy or productivity ranking is claimed.
- Lint is not clean. Repository-wide formatting cleanup is deferred to avoid broad unrelated rewrites. Model retraining, failed v2 artifact, model replacement, new hardware/providers/agents and deployment remain deferred.

## Short demonstration

1. Open the existing demo workspace. State: fictional nurses and scripted workload; experimental model outputs only where actually returned.
2. Show Overview/Capacity: normal and elevated example indicators, overloaded ward and reasons. These are illustrative workload scenarios, not a verified live shift.
3. Ask the existing assistant who may need support; show its sources/limitations. If the provider is unavailable, use manual review and keep the demo moving.
4. Open Request a nurse, choose break coverage, review the suggested recipient, then explicitly approve. Use the clearly local simulated Accept/Decline controls. Explain that this does not notify a real phone or transfer clinical responsibility.
5. In an isolated test hospital with migration 0008, open a consented nurse profile, use the action form, write a supportive note, opt into inbox notification and approve. Open the nurse app, acknowledge, then refresh Notifications and Activity History.
6. Record follow-up manually. Show later readings only if actually available; describe temporal change without attributing recovery to the intervention. Real inference showcase can be pre-warmed separately; never replace a missing model result with a scripted one.
7. Reset local request presentation using New request in demo mode or reload local fictional UI. Do not reset/delete hospital data or shared scheduler state. Existing inference showcase reset rules remain unchanged.

## Physical Android checklist (test hospital only)

- Sign in as the linked nurse; confirm active hospital/nurse association and consent. Use another hospital account to verify the message is invisible.
- Supervisor sends one check-in with acknowledgement through the existing notification composer. Record the message ID and stored count. Separately record Firebase submission result; it is not delivery evidence.
- Confirm banner on a physical device in foreground, background and terminated states. Open it; verify authenticated inbox content and recorded opened timestamp.
- Acknowledge once; refresh the web list and verify response/acknowledgement timestamp. Test Accept/Decline on a separate assistance message. Do not equate acceptance with completed coverage.
- Disable network, attempt reply, verify visible error and retry after reconnecting. Check the authoritative record before repeating an uncertain operation.
- Sign out, sign in as a second nurse, rotate/re-register the token and confirm no previous user's message content is exposed. Exercise cold-start opening and token refresh explicitly.
- Test the new atomic action separately: its notification is inbox-only, so refresh the inbox; no push banner is expected from that RPC.

## Rollback and continuation

No commits were made. Review the diff and commit this branch only after acceptance; do not push to main or rewrite published history. To roll back application changes, revert the eventual sprint commit(s) normally or restore only the listed sprint files from the parent after preserving further edits. Do not reset/clean the workspace. Leave additive migration columns and recorded events intact if rolling back the UI; do not delete hospital data. Disable the optional approval UI if migration 0008 has not been approved.

Next: review/apply 0008 to a test project, perform the physical checklist and browser rehearsal, resolve remaining lint debt as a separate bounded change, confirm production schema/secret configuration, then request explicit production deployment approval.

## Files changed

- `DEPLOYMENT.md`
- `HACKATHON-READINESS.md`
- `drizzle/migrations/0008_support_interventions.sql`
- `eslint.config.js`
- `src/components/action-form.tsx`
- `src/components/app-shell.tsx`
- `src/lib/assistant.functions.ts`
- `src/lib/auto-assign.ts`
- `src/lib/nurse-tools.ts`
- `src/lib/queries.ts`
- `src/lib/store.tsx`
- `src/routes/activity.tsx`
- `src/routes/ask.tsx`
- `src/routes/dashboard.tsx`
- `src/routes/nurses.$id.tsx`
- `src/routes/request.tsx`
- `src/routes/support.tsx`
- `src/test/action-form.test.tsx`
- `src/test/assistant.test.ts`
- `src/test/auto-assign.test.ts`
- `src/test/db/multi-tenant-rls.test.ts`
- `src/test/nurse-tools.test.ts`
- `src/test/request-approval.test.tsx`

## Test hospital simulated monitoring (2026-12-12)

Goal: show the full WeCare loop inside one authenticated test hospital (nursecare-test) without requiring the public demo. The demo workspace stays as an optional guest experience.

What changed (reusing the existing scheduler, `/api/demo-band-tick`, Gradio inference, band tables, alerts, action form, notifications and assistant tools):
- Migration `drizzle/migrations/0009_test_hospital_simulation.sql` (depends on 0001 and 0003; not applied remotely):
  - `hospitals.is_simulation_sandbox` defaults to false. It is not in the tenant UPDATE grant, so only an operator can set it.
  - `simulated_band_links` links a band code to an existing test nurse. Composite tenant foreign key, one band per nurse.
  - A trigger rejects links in non-test hospitals.
  - Reads require `authorize_nurse_action(..., 'nurse.view_summary')`, which covers membership and consent.
  - RPCs: `hospital_simulation_enabled`, `set_simulated_band_link` (hospital admin or supervisor of a consented nurse), and `simulated_band_roster` (security invoker, read-only).
- Simulated readings and model results stay in `demo_band_state`/`demo_band_history`. Nothing is written to `sensor_readings`, `predictions` or other hospital records. Test-hospital alerts do not write the demo workspace's local store.
- UI:
  - Live Bands and Live Feed work in a test hospital, showing linked test nurses only.
  - Nurse profile: a Simulated band panel (link/unlink, latest result).
  - Overview: a simulated monitoring strip.
  - Alert toasts are titled `[Simulated]` and open the nurse profile.
  - Every surface states that readings are simulated (not measurements) and that the stress level is the model's actual output on them.
- Supervisor action uses the existing nurse-profile action form (explicit approval, optional inbox notification via `approve_support_intervention` with no prediction ID) and the existing Notifications composer for push.
- Ask NurseCare accepts an optional `hospitalId`. The server reads the roster as the signed-in user (RLS) and works only if the database confirms a test hospital. In that mode the tools list linked test nurses and band history, give no workload or capacity recommendation (none is recorded), and handbook RAG is unchanged. Test nurse names and simulated results are sent to Gemini; real hospitals send nothing.

Verification:
- 201 tests ran: 190 passed, plus 9 new tests (2 PGlite RLS, 7 unit).
- The 11 failures (`action-form`, `request-approval`) come from the uncommitted `useUiText` localization edits in the working tree. They pass with those three files stashed.
- `tsc --noEmit` passed, `npm run build` passed, and `mcp:test` passed.
- No browser run against a hosted test hospital: the migration is not applied.

Manual steps (need approval):
1. In the nursecare-test Supabase project, run 0009 (after 0003–0007).
2. Then run `UPDATE public.hospitals SET is_simulation_sandbox = true WHERE slug = '<test hospital slug>';`
3. As a supervisor, open a consented test nurse's profile and choose a band (N-001…N-005; N-003 is the calm control).

Limits:
- The five bands are shared with demo visitors, who can also raise or rest them.
- Linking a band starts no new calibration.
- An approved support action references no prediction, because simulated results are not hospital predictions.
