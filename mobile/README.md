# NurseCare Monitor: nurse app (Flutter, Android)

This is the nurse companion app for NurseCare Monitor. A nurse uses it to:

- receive supervisor messages,
- answer them (Accept, Decline or Acknowledge),
- manage their own monitoring consent.

The app uses the same Supabase backend and database security rules as the website. Push alerts (Firebase Cloud Messaging) carry only an opaque message id; the content is fetched after sign-in.

## Configuration

- `config/app.json`: the public URL and publishable key of the live project.
- `config/test.json` (git-ignored): the same values for the test project.
- `android/app/google-services.json` (git-ignored): enables push alerts. Without it, the app falls back to refreshing the inbox.

## Commands

```powershell
flutter test
flutter analyze
flutter build apk --debug --dart-define-from-file=config/test.json
flutter run --dart-define-from-file=config/test.json
```

Design: `../docs/architecture/mobile-app-design.md`. Demo runbook: `../docs/hackathon-mobile-demo.md`.

## Personal overview and requests

The nurse app now opens a personal overview with the latest stress estimate and a
bar summary of up to 100 recent valid prediction records. Counts represent records,
not minutes or a burnout diagnosis. Estimates older than five minutes are marked
unavailable. Reads are scoped to the active hospital and linked nurse, with RLS.

Requests needing a reply appear first. The inbox refreshes on push, on app resume,
and every 15 seconds; the overview refreshes every 30 seconds and supports pull to
refresh. Accept/Decline continues to use the existing authorized response RPC.

Recovery buffers and the website's complete automatic/manual reports do not yet
have a shared production backend, so this app does not fabricate those states.
The website's fictional scheduler data is not shown as a real nurse's readings.

## Account identity

The overview shows the linked nurse's name, nurse code (labelled Nurse ID), ward,
hospital and membership role. Account details expands to show the authenticated
email. The signed-in profile supplies the name when the linked nurse's name is
missing. Reads remain in `Repository`, under the user's RLS session, scoped to
the active hospital, membership and nurse. Missing fields have explicit labels;
failed identity reads can be retried without blocking requests or consent.

Build the arm64 test update using the existing Android signing configuration:

```powershell
flutter build apk --release --target-platform android-arm64 --split-per-abi --build-name=1.0.2 --build-number=3 --dart-define-from-file=config/test.json
```

Before distributing, compare the APK certificate with the installed package.
Install with `adb install -r build/app/outputs/flutter-apk/app-arm64-v8a-release.apk`
(do not uninstall: preserve session, consent and notification permissions).
Confirm the signed-in identity, send a check-in from the test supervisor account,
open the push and acknowledge it, then confirm the reply on the supervisor dashboard.
Repeat with the app in the background. These device checks require a connected phone;
passing unit tests and matching local APK certificates do not establish delivery.
