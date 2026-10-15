# ADR 0028: Push rides the Expo push service through one hand-rolled client; a push token belongs to a session; dead tokens are pruned from tickets and a daily receipts cron; no web push

Date: 2026-09-14
Status: accepted
Deferred by ADR-0031: accepted, not scheduled — ships with slice 9 (#43) once slice 8 is live and Keepers ask to hear of misses without opening the app.

## Context

Remote push is the last device-local stand-in: one repeating local
notification exists (`src/lib/reminders.ts`), no token table, no sender.
ADR-0023 made every notification a server-written row with stored copy and
handed this slice a post-commit send hook; ADR-0021 handed it the cron route
pattern. Two transports were on the table. Raw FCM/APNs means a Firebase
service account with OAuth 2.0 access tokens minted per send and one HTTP
request per message, plus an APNs key with HTTP/2 and ES256 provider JWTs on
a rotation schedule — two credential systems, two payload dialects, two
dead-token vocabularies, and two native token kinds on the client. The Expo
push service (`exp.host/--/api/v2/push/send`) takes one JSON array (≤ 100
messages, 600/s per project, ≤ 4 KiB each) for one token shape on both
platforms, answers with tickets, and reports the providers' verdicts as
receipts (≤ 1000 ids per request, available for 24 hours, ~15 minutes after
a send); `DeviceNotRegistered` in a ticket or a receipt means the device
unsubscribed or uninstalled, and Expo's guidance is to stop sending to that
token "to maintain good standing with notification providers". It needs an
EAS project id (`eas init` — an Expo account, not EAS Build; dev builds stay
local `expo run:*`, ADR-0018), an FCM V1 service-account key and an APNs key
uploaded to EAS, `google-services.json` in the app, and it offers an
optional access token that makes requests without it fail. The installed
`expo-notifications` (56.0.17) already re-maps rotated native tokens to the
same Expo token by itself; `getExpoPushTokenAsync` needs the project id and
the native bundle identifier. Its own server SDK is ESM-only and requires
Node ≥ 22.12, while the server is CommonJS-compiled TypeScript with no
pinned runtime.

Token ownership had a fact to lean on: Better Auth 1.6.17 deletes the
session row on sign-out (`deleteSession`), on password change with
`revokeOtherSessions` and on account deletion, and its sliding refresh
updates the same row in place — a session is exactly "this device, signed
in as this user, until revoked".

## Decision

- **Transport: the Expo push service.** No raw FCM/APNs, now or as a
  fallback. Enhanced push security is enabled on the EAS project;
  `EXPO_ACCESS_TOKEN` is read through `required()` — production refuses to
  boot without it (ADR-0004's rule), dev sends unauthenticated unless the
  token is in `.env.local`.
- **One hand-rolled client**, `server/lib/expo-push.ts`: `sendPushMessages`
  (chunks of 100) and `getPushReceipts` (chunks of 1000) over global `fetch`
  with `AbortSignal.timeout(5000)`, the bearer header when configured, and
  minimal ticket/receipt types. No retries, no gzip, no `expo-server-sdk`.
  `package.json` pins `engines.node` so Vercel and local agree.
- **A push token belongs to a session.** `push_tokens`: `token` (primary
  key, validated `^Expo(nent)?PushToken\[[^\]]+\]$`), `user_id` and
  `session_id` foreign keys with `ON DELETE CASCADE`, `platform`, timestamps,
  and the latest send's `ticket_id` / `ticket_at`. `PUT /push/token` upserts
  on the token and moves it to the caller's current session; `DELETE
  /push/token` removes the caller's own row, idempotently. Sign-out,
  password change, reset and deletion therefore revoke tokens with no client
  code; the sender joins live sessions (`expires_at > now()`). No
  installation id, no per-user key.
- **Registration** runs on every launch and foreground after the profile
  refetch: one permission request per sequence (the existing prompt
  timing), then the Expo token is fetched and `PUT`; a device that finds
  permission denied while holding a remembered token `DELETE`s it — the
  server never sends into a known void. Settings states the denial honestly
  with a link to the OS settings; nothing re-prompts.
- **Dead tokens.** A `DeviceNotRegistered` ticket deletes the row at send
  time. The latest ticket per token is stored on the row, and a daily cron
  route in the ADR-0021 pattern — `GET /api/cron/push-receipts`, `bearerAuth`
  on `CRON_SECRET`, `0 5 * * *` — fetches receipts for tickets older than
  fifteen minutes: `DeviceNotRegistered` prunes the row; `ok`, a missing
  receipt or any other error clears the ticket; credential errors are
  logged loudly and fail the run. A dead token fails every send, so its
  latest ticket is enough. No ticket table, no retries.
- **No web push.** Expo's service does not deliver to web, and web is a
  preview surface (ADR-0017/0018); the inbox is the web story.

## Considered options

- **Raw FCM HTTP v1 + APNs.** Rejected: two ops surfaces and two feedback
  vocabularies for a benefit (no third party in the path) nobody asked for.
- **`expo-server-sdk`.** Rejected: a module-format and runtime constraint
  to resolve on Vercel for retry and concurrency features the volume does
  not need; the API is two POSTs.
- **Rows keyed by user plus a client-minted installation id, deleted by
  the client at sign-out.** Rejected: leaks whenever that `DELETE` fails;
  the session cascade is free and stronger.
- **Tickets only, no receipts.** Rejected: most `DeviceNotRegistered`
  verdicts arrive in receipts, and the vendor warns providers block apps
  that keep sending to dead tokens.
- **A `push_tickets` table.** Rejected: a queue for a fact the token row
  can carry.
- **Web push via VAPID and a service worker.** Rejected: a hosted HTTPS
  site, a second sender and a surface the ADRs do not treat as product.

## Consequences

- Owner prerequisites before the client push sub-issue: an Expo account
  and `eas init`, a Firebase project with an FCM V1 service-account key
  uploaded to EAS and `google-services.json` committed, an Apple Developer
  membership with an APNs key in EAS (`eas credentials`), enhanced push
  security switched on and `EXPO_ACCESS_TOKEN` set on Vercel and in
  `.env.local`, and — if slice 2 has not landed — `ios.bundleIdentifier`
  and `android.package`.
- Push is exercised on dev builds only (a device, or a simulator on
  Xcode 14+ / iOS 16+, or an emulator with Play services); Expo Go covers
  everything else, including the local reminder.
- Accepted bounds: an offline sign-out leaves its session and token until
  the next sign-in on that phone or expiry (the bound ADR-0017 already
  accepts for the session); a password change revokes the changing device's
  token until its next launch or foreground.
- ADR-0016 needs no new statement: sessions cascade tokens.
- The test harness gains `seedSession`, since `asUser`'s mocked session id
  must exist for the foreign key.
