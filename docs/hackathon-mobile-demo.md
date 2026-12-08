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

```powershell
cd mobile; S:\flutter\bin\flutter run --dart-define-from-file=config/test.json
```

Sign in on the website as the supervisor and on the phone as the nurse. Send a "Check-in" to Demo Nurse Ayesha, then tap Accept on the phone.

## If there is no time for setup

- **Website:** demo mode works as before.
- **App:** show it installed, with the sign-in screen, and the design in `docs/architecture/mobile-app-design.md`.
- **Push alerts:** present them as the next step. Don't claim pushes work until they have been tested end to end.
