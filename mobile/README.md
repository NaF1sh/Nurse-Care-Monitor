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
