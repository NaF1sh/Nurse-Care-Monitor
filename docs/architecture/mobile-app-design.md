# Mobile App Design: a second full portal, not a companion

Status: **design proposal for review.** Nothing in the mobile app is built yet. The backend pieces it relies on (migrations 0001/0002, notification RPCs, push sending) exist on `feature/multi-hospital-foundation`.

## 1. Goal

Any user should be able to use NurseCare Monitor **entirely from the phone**: nurses, supervisors, hospital admins, and later platform admins. The website stays a first-class portal too. Neither client is "the main one". Both are thin clients over one shared backend.

## 2. Core principle: one backend, two equal clients

```mermaid
flowchart LR
  subgraph Clients
    W[Website<br/>TanStack Start on Vercel]
    M[Mobile app<br/>Flutter]
  end
  subgraph Backend["Shared backend (single source of truth)"]
    DB[(Supabase Postgres<br/>RLS + RPCs = all rules)]
    API[/Versioned HTTP API /api/v1<br/>on the same Vercel deployment/]
    AUTH[Supabase Auth]
  end
  HF[Hugging Face model]
  FCM[Firebase Cloud Messaging → Android / APNs]

  W -- reads/writes via RLS --> DB
  M -- reads/writes via RLS --> DB
  W -- server functions --> API
  M -- HTTPS + user JWT --> API
  W & M --> AUTH
  API -- authorize as user, then act --> DB
  API --> HF
  API --> FCM
  FCM --> M
```

The rules this design follows:

1. **Every business rule lives in the database or the API, never in a screen.** Who can see which nurse, who can message whom, consent, and invitations are already enforced in PostgreSQL (0001/0002). A new client gets correct behaviour automatically.
2. **There is a stable public API for server-side work.** TanStack `createServerFn` endpoints are internal to the website (generated URLs, framework serialization), so a phone cannot depend on them. Server-only operations move into plain modules (`src/server/*`). The website's server functions call those modules, and a versioned REST layer `/api/v1/*` exposes the same modules to the phone. Server-only operations include sending pushes, calling the model and anything that needs the service role. Example: `sendNurseNotifications` becomes `notifications.service.ts`, used by both the server function and `POST /api/v1/notifications`.
3. **Contract, not shared code.** The app is Dart, so it shares no source with the website. The contract is the database (RLS, RPC names and argument shapes) plus `/api/v1`. The few client rules that exist on both sides (workspace selection, input limits, stress labels) are documented here and tested on each side. The app lives in `mobile/` with its own toolchain, so the Lovable sync is unaffected.
4. **Feature flags per platform, not per role.** Both clients render features from the same role and permission model (`my_context()`). A screen missing from one client is a backlog item, not a permission difference.

## 3. Technology choice

**Decision: Flutter (Dart), Android first.**

| Option | Why not / why |
| --- | --- |
| Installable web app | Weak push on iOS, no Bluetooth; not enough as a main portal |
| Capacitor wrapper | Fast parity, but the desktop-dense UI on a phone |
| Expo React Native | Would share TypeScript with the website |
| **Flutter** | Chosen: native UI quality on Android and iOS, official `supabase_flutter`, first-class Firebase Messaging, strong health and Bluetooth packages (`health`, `flutter_blue_plus`) for the smartwatch phase |

Costs that were accepted:
- No code is shared with the website.
- The team must learn Dart.
- Push goes through FCM directly. The server signs a short-lived Google OAuth token from a Firebase service-account secret (`src/lib/fcm.server.ts`).

Packages: `supabase_flutter`, `firebase_core` and `firebase_messaging`, `flutter_local_notifications` (foreground and urgent channel), `flutter_secure_storage`.

## 4. Feature parity plan (mobile)

| Area | Nurse | Supervisor | Hospital admin | Phase |
| --- | --- | --- | --- | --- |
| Sign in, verify email, reset password, accept invitation (deep link) | ✓ | ✓ | ✓ | M1 |
| Workspace switcher (multi-hospital) | ✓ | ✓ | ✓ | M1 |
| Inbox: receive push, read, accept/decline/acknowledge | ✓ | — | — | M1 |
| Consent screen (grant/withdraw, version shown) | ✓ | — | — | M1 |
| My wellbeing summaries (own predictions) | ✓ | — | — | M2 |
| Request support / break | ✓ | — | — | M2 |
| Live board: department nurses + latest consented summaries | — | ✓ | ✓ | M2 |
| High-stress and response alerts as push | — | ✓ | ✓ | M2 |
| Send check-in / coverage message | — | ✓ | ✓ | M2 |
| Record intervention (manual action) | — | ✓ | — | M2 |
| Shifts and handovers (view, approve) | view own | ✓ | ✓ | M3 |
| Members, invitations, departments, policies | — | — | ✓ | M3 |
| Audit log (read) | — | — | ✓ | M3 |
| Demo mode (synthetic, no database) incl. model simulation | ✓ | ✓ | ✓ | M2 |
| Platform admin (registrations, hospital status, legacy mapping) | — | — | — | Web only until needed |

After M3, the mobile app covers every hospital role's daily work. Bulk configuration can stay web-first without blocking anyone.

## 5. Notifications design

- **Events:** supervisor message → nurse; nurse response or support request → sender or department supervisors; high-stress summary (consented only) → current department supervisors and shift holders; invitation and membership changes → the affected user; registration decisions → applicant.
- **Routing:** recipients are computed in the database from the same rules as access. Someone who cannot see an item is never notified about it.
- **Payload privacy:** pushes carry only a generic title and an opaque `notification_id`. No names, message text or stress levels appear on lock screens or pass through Google or Apple. The app fetches the content after authenticating (implemented in `src/lib/push.ts` and `src/lib/fcm.server.ts`).
- **Multi-hospital:** the notification row has `hospital_id`. Tapping a push from another hospital switches workspace before opening it.
- **Device registry:** `push_devices` (0002), `provider = 'fcm'`. Sign-out unregisters the device token, and FCM `UNREGISTERED`/404 replies revoke it. Hospital policy may later add quiet hours and escalation (`support_escalation_minutes` already exists in `hospital_policies`).
- **Delivery honesty:** the sender sees "stored" versus "pushed to N devices". A push is never reported as read until the nurse opens the message (`read_at`).

## 6. Security on the phone

- Auth sessions are kept in `flutter_secure_storage` (Android Keystore / iOS Keychain), never in plain shared preferences. Biometric or PIN app lock is optional per hospital policy.
- No raw physiological data is cached on the device. Summaries are cached in memory only, and all cached state is cleared on sign-out or workspace switch (same scoping rule as the web query keys).
- Deep links (`nursecare://` plus universal or app links) for invitations and password reset use the same single-use, email-bound tokens. A link never carries credentials.
- The demo build uses synthetic identities with no database session, exactly like the website.
- Model inference from the phone goes through `/api/v1/model/*`. Subject IDs are issued and checked server-side. The bearer-suffix limitation documented for the website must be fixed before any real nurse data flows.

## 7. Delivery steps

1. **M1 does not need the API layer.** A nurse's inbox, responses, consent and device registration all go straight to Supabase through RLS and RPCs. Sending stays on the website (`sendNurseNotifications`).
2. **M1 app:** Flutter project in `mobile/`: sign-in, workspace, nurse inbox with push, consent.
3. Configure push (manual, one-time, free):
   - Create a Firebase project and add the Android app; `google-services.json` goes in `mobile/android/app/`.
   - Put the service-account JSON in Vercel as `FIREBASE_SERVICE_ACCOUNT_JSON` (server only).
   - iOS later needs an Apple Developer account (paid) and an APNs key uploaded to Firebase.
4. **M2 adds `/api/v1`** (supervisors sending from the phone, model simulation): server-only logic moves to shared modules used by both the website's server functions and the API routes. Then supervisor screens; M3 adds admin screens.
5. Apply migrations 0001 and 0002 to staging before any real-account testing (see `migration.md`).

## 8. Open decisions for the team

1. ~~Expo or Capacitor~~: decided, Flutter.
2. Android-first (assumed), iOS later (needs a paid Apple account).
3. Should supervisors receive automatic high-stress pushes in M2, and at what threshold and cool-down?
4. Should nurses be able to message supervisors freely, or only respond to messages and raise support requests?
