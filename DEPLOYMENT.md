# Nurse Stress Monitor — Setup & Deployment

## Environment variables
| Name | Where | Purpose |
|---|---|---|
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_SUPABASE_PROJECT_ID` | auto (Lovable Cloud) | Browser client. Publishable, safe in frontend. |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | auto, server only | Trusted server writes (sensor readings, predictions). Never in browser code. |
| `HF_API_TOKEN` | optional server only | Sent only after a Gradio authentication rejection. Public Spaces need no token. |
| `GRADIO_SPACE_URL` | optional server only | Override the existing Gradio Space URL. |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | server only | Existing demo assistant and handbook retrieval. |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | server only | Optional FCM push; inbox storage works independently. |

## Database
Tables: `profiles`, `user_roles`, `nurses`, `sensor_readings`, `predictions`, `manual_actions` (migrations in `drizzle/migrations`). Migration `0001_multi_hospital_foundation` (multi-hospital tenancy, not yet applied) is described in `docs/architecture/migration.md`.
- RLS is on for every table.
- With migration 0001, signup creates a profile only. Tenant access comes from invitations or approved registration and hospital memberships. Legacy `user_roles` grants no tenant access. Follow `docs/architecture/migration.md`; never use legacy role insertion to grant access.
- Browsers cannot insert sensor readings or predictions; only server code with the service role can.
- Manual actions: only for active nurses the user can access, author must be the signed-in user, linked prediction must belong to the same nurse, rows are immutable.
- Data older than 30 minutes is shown as "Stale".
- Retention policy for sensor readings / predictions: not yet defined (decide before go-live).

## Deploy
1. Click **Publish** in the Lovable editor (top right). Frontend changes need **Update** in the publish dialog; database changes apply immediately.
2. Confirm schema migration status in a test environment and provision hospital membership through the documented approval/invitation flow. Production deployment requires explicit approval.
3. Admin adds nurses and assigns supervisors.

## Live Simulation (demo)
- `/simulation` generates synthetic readings for five demo nurses (N-001…N-005) every 30 s, fully in the browser — nothing is written to the real database, and the page is clearly marked as demo data.
- The page streams 4 Hz samples (every 250 ms) per demo nurse and, every 30 s, sends only new collected samples to the public Gradio Space `aahsann/JUSTNOva_Deepfake_Detector` (`/predict`) from the server. Start/resume never resets calibration; `/health` drives the model indicator. Optional server secrets: `GRADIO_SPACE_URL` (override), `HF_API_TOKEN` (only after authentication rejection), `GRADIO_REQUEST_TIMEOUT_MS` (default 90000, valid 1000–300000). Failures show actual errors — never an invented result.
- Per-subject requests are serialized across this browser's same-origin tabs, with sent/acknowledged timestamp watermarks in local storage. Timed-out, interrupted or invalid-response batches are never replayed; the subject is paused as uncertain, even after reload. Sampling remains 4 Hz; pending queues are bounded to 600 samples. A different browser/device is not covered by these browser locks.
- Safe remote recovery requires Hugging Face to lock `process_request()` per subject, accept an idempotent batch ID, and expose a read-only acknowledgement/status endpoint returning the last accepted timestamp, batch ID and cached result. Status reads must acquire the same lock after pending work completes. Only then can the website reconcile uncertain batches without retrying or resetting calibration. No such server change is applied here. Cross-device clients also need this server-side ordering protection.
- Historical model-load failures are not current health verification. Check `/health` before demonstrating; model changes remain deferred.
- Migration 0008 adds optional atomic support approval plus a nurse inbox message. It is not applied by a website deployment. See `HACKATHON-READINESS.md` for validation and limitations.

## Vercel (NurseCare Monitor)

The existing Lovable configuration includes Nitro and auto-detects Vercel. Do not add another Nitro plugin or deploy only the static assets: SSR and Gradio server functions are required.

- Import `NaF1sh/Nurse-Care-Monitor` and confirm the intended connected branch with the owner. Do not change production branch settings as part of local validation.
- `vercel.json` uses `npm ci` and `npm run build`, retaining the tested npm lockfile rather than the older Bun lockfile.
- To validate the target locally in PowerShell: `$env:NITRO_PRESET='vercel'; npm.cmd run build`. Nitro emits `.vercel/output` with SSR functions and static assets. Clear the variable afterward.
- The existing tracked `.env` contains Supabase public connection settings only. For managed configuration, set `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_SUPABASE_PROJECT_ID` in Vercel. SSR fallback names are `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`.
- Optional Gradio credentials (`HF_API_TOKEN`) belong only in Vercel server environment variables, never in a `VITE_` variable. Public Spaces need no token.
- Add the final Vercel URL and `/reset-password` to Supabase Auth's allowed redirect URLs for confirmation and recovery flows. Preserve existing Lovable URLs.
- Deployments use existing Supabase records and policies; deploying the website does not migrate or reset the database.

Official hosting reference: https://vercel.com/docs/frameworks/full-stack/tanstack-start
