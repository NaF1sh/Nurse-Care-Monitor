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
