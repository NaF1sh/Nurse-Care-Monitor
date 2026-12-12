# Hackathon demo: website → phone → website

What it shows (all real, nothing simulated):
1. The supervisor sends a check-in on the website.
2. The nurse's phone buzzes.
3. The nurse taps **Accept**.
4. The reply appears in "Replies from nurses' phones" within 15 seconds.

Everything runs against a separate **test** Supabase project. The live site and live database are never touched.

## Already done

- **Test project `nursecare-test`:**
  - Migrations 0000-0002 are applied.
  - "Confirm email" is off, because the demo addresses are not real inboxes.
- **Demo accounts:** `supervisor@demo.nursecare.test` and `nurse@demo.nursecare.test`.
  - Their generated passwords are in the git-ignored `.env.test.local`.
- **Demo hospital:** `supabase/demo/demo-hospital.sql` was run.
  - "Demo General Hospital" has an ICU, the supervisor (assigned to the ICU), and nurse Ayesha with her consent recorded.
- **Local config (git-ignored):**
  - `.env.test.local` configures the website.
  - `mobile/config/test.json` configures the app.
- **Website against the test project:** run the `dev-testdb` launch configuration (port 8092).
  - It loads `.env.test.local` into the server process.
- **Checked so far:** a check-in sent from the website is stored and shows as "Delivered · not opened".

## Still needed for phone pushes

1. **Firebase** (free): console.firebase.google.com → Add project.
   - Add an Android app with package `com.nursecare.monitor`.
   - Put `google-services.json` in `mobile/android/app/`.
   - Create a service-account key and save it as `mobile/firebase-service-account.json`.
   - Both files are git-ignored.
2. **Test project secret key:** paste it into `SUPABASE_SERVICE_ROLE_KEY` in `.env.test.local`.
   - Find it at Supabase → Settings → API Keys → Secret keys.
3. **Android phone** with USB debugging on, or the Android emulator.

Without these, the app still works: the inbox refreshes every 60 seconds and when the app is opened.

## Run

### Staging SQL verification and support migration 0008

The existing test configuration points to project reference
`eouhtfpaijseeloqhfyg` at `https://eouhtfpaijseeloqhfyg.supabase.co`.
Before SQL writes, confirm in the Supabase dashboard that this reference belongs
to `nursecare-test`, and use only that project's database connection. The default
`.env` also references this project; a filename alone is not an environment guard.

Store the database connection privately in the git-ignored `.env.test.local`:

```dotenv
LOVABLE_DB_MIGRATION_URL="<PostgreSQL connection URI from nursecare-test, including its database password>"
```

Copy the URI from that project's Connect dialog, using a direct connection or a
session pooler connection reachable from this machine. Replace the password
placeholder with the database password, URL-encoding special characters. Retain
the dashboard's host, port, database and username. This is a database credential,
not the publishable key, service-role key or a demo user's password. Do not paste
it into chat or put it in mobile configuration or a `VITE_` variable.

The migration runner reads `LOVABLE_DB_MIGRATION_URL` from its process environment;
it does not explicitly load `.env.test.local`. Any SQL verification/application
script must load that file deliberately, validate the target reference, inspect
the current schema and take a backup before applying changes transactionally.
The Drizzle journal currently registers only 0000–0002: do not run a blanket
migration or reset expecting it to apply 0008. If an earlier 0008 was already
applied, prepare a forward migration instead of replaying the original SQL.

Run the read-only configuration/API preflight with:

```powershell
node scripts/verify-test-environment.mjs
```

It prints no keys or passwords and performs only GET requests. A successful
public API check confirms reachability, not the project's dashboard name or
the installed SQL function/grants. A service-role key is optional for additional
read-only account/schema checks and does not replace the SQL connection.

```powershell
cd mobile; S:\flutter\bin\flutter run --dart-define-from-file=config/test.json
```

Sign in on the website as the supervisor and on the phone as the nurse. Send a "Check-in" to Demo Nurse Ayesha, then tap Accept on the phone.

## If there is no time for setup

- **Website:** demo mode works as before.
- **App:** show it installed, with the sign-in screen, and the design in `docs/architecture/mobile-app-design.md`.
- **Push alerts:** present them as the next step. Don't claim pushes work until they have been tested end to end.
