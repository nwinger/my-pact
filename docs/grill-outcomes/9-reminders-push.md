# Grill outcome — slice 9: Reminders & push — from local stand-in to Expo push

Self-answered grilling (per `AGENT-BRIEF.md`) of prompt 9 in
`docs/grill-prompts.md`. Grounded in: the prompt's file list, `CLAUDE.md`,
`CONTEXT.md` (as integrated through slices 3 and 8 — Account, Check-ins and
Notifications sections), `README.md`, ADR-0001…0027 (0025/0026/0027 are
slice 3's, integrated while this grill ran; 0023/0024 are slice 8's),
`docs/backend-setup.md`, the slice 5/10 outcome paragraphs, the binding
outcome files `8-notifications.md` (ADR-0023/0024; every row is server-written
through one `notify` helper with stored copy; the push hook is post-commit),
`3-profile-settings.md` (ADR-0027: `remindersEnabled` lives on the account and
scopes ONLY the daily reminder), `7-server-cron.md` (ADR-0021/0022: the cron
route pattern, `CRON_SECRET`, Hobby cadence facts, "local-time reminders are
not schedulable on Hobby"), `6-check-ins.md` (ADR-0012/0013), the slice-2
ADRs (0018–0020: local `expo run:*` dev builds, no EAS Build; bundle ids set
by slice 2's Apple sub-issue) and the slice-1 ADRs (0014–0017: sessions are
DB rows, revoked by reset and deletion), and the code as of `402d00f`
(`src/lib/reminders.ts`, `src/app/{settings,_layout,inbox,index}.tsx`,
`src/store/{use-store,use-auth,types}.ts`, `src/lib/{api,dates,pacts}.ts`,
`src/screens/home.tsx`, `server/{app,auth,env}.ts`, `server/db/{schema,
auth-schema}.ts`, `server/routes/{users,friends,pacts,shared}.ts`,
`server/lib/{severance,dates}.ts`, `server/test/harness.ts`,
`api/[[...route]].ts`, `vercel.json`, `app.json`, `.env.example`,
`package.json`, `vitest.config.ts`).

Slices 3, 7 and 8 are grilled and integrated but not implemented
(`server/lib/notifications.ts` `notify`, `server/routes/cron.ts`,
`sweepCreator`, `refreshMe`/`syncTimezone`, the account `remindersEnabled`
exist only as specs in #33–#38 and slice 3's sub-issues). Every decision
below assumes those land first and attaches to the seams they define.

Facts verified during the session (installed source, vendor docs via
context7, npm registry — never assumed):

- **expo-notifications 56.0.17** (`node_modules/expo-notifications/build`).
  `getExpoPushTokenAsync` needs a `projectId` (`Constants.easConfig.
  projectId` or `expoConfig.extra.eas.projectId`, else it throws
  `ERR_NOTIFICATIONS_NO_EXPERIENCE_ID`) and an `applicationId` (read by
  expo-application from the native bundle id / package); it POSTs the native
  token to `exp.host/--/api/v2/push/getExpoPushToken` and switches on the
  module's own auto-registration side effect (`DevicePushTokenAutoRegistration
  .fx.js`), which re-maps a rotated native token to the same Expo token with
  no app code. Tokens read `ExponentPushToken[…]`. `getDevicePushTokenAsync`
  calls `warnOfExpoGoPushUsage`: **throws on Android in Expo Go, warns on
  iOS** — SDK 53 removed Android remote push from Expo Go; local
  notifications stay supported in Expo Go on both platforms. `setNotification
  Handler` decides display **only for notifications received while the app
  is running**; with no handler nothing is shown; it must answer within 3 s.
  `requestPermissionsAsync` defaults to alert + badge + sound on iOS; the
  module's Android manifest declares `POST_NOTIFICATIONS` and
  `RECEIVE_BOOT_COMPLETED` (scheduled notifications are restored after a
  reboot). `setBadgeCountAsync` needs `allowBadge` on iOS; not every Android
  launcher shows badges. Triggers: one-off `date` (timestamp), `daily`,
  `weekly`, `calendar`, `timeInterval`; on Android the scheduler uses
  `setExactAndAllowWhileIdle` when exact alarms are permitted (pre-12 or
  `canScheduleExactAlarms()`), else the inexact `setAndAllowWhileIdle`
  (`ExpoSchedulingDelegate.kt:106-114`); a fallback channel exists, so
  nothing needs a channel to display. A `NotificationResponse` carries
  `notification.request.content.data` and `actionIdentifier`;
  `addNotificationResponseReceivedListener` plus
  `getLastNotificationResponseAsync` cover warm taps and cold starts (the
  `useLastNotificationResponse` hook cannot be lazily required, which
  `reminders.ts` must do on Android Expo Go). The config plugin writes the
  `aps-environment` entitlement (default `development`), the Android small
  icon and colour, and custom sounds. Web: a VAPID/service-worker
  `getDevicePushTokenAsync.web.js` exists, but Expo's guide states "Expo
  notifications do not support web platforms".
- **Expo push service** (docs `push-notifications/sending-notifications`,
  `push-notifications-setup`, `fcm-credentials`, `faq`). `POST https://exp.
  host/--/api/v2/push/send` takes a JSON array: **≤ 100 messages per
  request, 600 notifications per second per project, ≤ 4 KiB per message**;
  fields `to`, `title`, `body`, `data`, `sound`, `badge` (iOS), `channelId`
  (Android), `priority`, `ttl`, `categoryId`, `collapseId`, … The response
  is one **ticket** per message — `{ status: 'ok', id }` or `{ status:
  'error', message, details: { error } }`. **Receipts** (`…/push/
  getReceipts`, ≤ 1000 ids per request) are the providers' verdicts: check
  ~15 minutes after sending; **available for 24 hours**. `DeviceNotRegistered`
  (in a ticket or a receipt) means the device unsubscribed or uninstalled —
  "stop sending notifications to that specific push token to maintain good
  standing with notification providers"; `MessageTooBig` (> 4 KiB),
  `MessageRateExceeded` (back off), `MismatchSenderId` / `InvalidCredentials`
  (credentials). **Enhanced push security**: an access token from the EAS
  dashboard sent as `Authorization: Bearer`; once enabled, requests without
  it fail `UNAUTHORIZED`. Credentials: an FCM V1 service-account JSON
  uploaded to EAS (CLI or dashboard) **and** a `google-services.json`
  referenced from the app config; iOS needs a paid Apple Developer account
  and an APNs key held by EAS (`eas credentials`); the project id comes from
  `eas init`. Testing needs a physical device or a supported simulator —
  Android emulators with Google Play services, iOS simulators on Xcode 14+ /
  macOS 13 / iOS 16+; "Expo Go does not support push notifications in SDK
  53 and later" (FAQ).
- **expo-server-sdk-node** 7.2.0 (npm registry): **ESM-only,
  `engines.node >= 22.12`**, depends on undici / promise-limit /
  promise-retry. Its README: "Apple or Google may block apps that continue
  to send notifications to devices that have blocked notifications or have
  uninstalled your app."
- **Vercel** (`vercel/vercel` source): the default Node for builds is the
  latest non-discontinued major (24.x; 22.x and 20.x supported; 20.x
  discontinues 2026-10-01); `engines.node` pins it; the Node builder
  defaults TypeScript to `module: NodeNext`, deferring to `package.json#type`
  (absent here → CommonJS output). `@vercel/functions`' `waitUntil` extends
  a handler's lifetime for one promise and **silently no-ops without the
  Vercel runtime context** (i.e. under `@hono/node-server`). Cron facts are
  ADR-0021's: Hobby runs each job once a day inside its UTC hour; 100 jobs.
- **FCM HTTP v1** (firebase docs): every send needs a short-lived OAuth 2.0
  access token minted from a service account (`firebase.messaging` scope),
  one message per `…/messages:send` request. APNs is HTTP/2 with ES256
  provider JWTs on a rotation schedule and its own `410 Unregistered`
  feedback — the raw path is two credential systems, two protocols, two
  payload dialects and two feedback vocabularies.
- **Better Auth 1.6.17** (installed): `POST /sign-out` →
  `internalAdapter.deleteSession(token)` → `deleteWithHooks(…, 'session')`
  — **the session row is deleted** (no secondary storage here); the sliding
  refresh is `updateSession(token, { expiresAt })` on the **same row**;
  password change with `revokeOtherSessions` and account deletion call
  `deleteUserSessions`. The bearer plugin HMAC-verifies `Authorization:
  Bearer` and replays it as the session cookie; `getSession` yields
  `{ session: { id, token, expiresAt, … }, user }`, and `server/app.ts` sets
  both on the Hono context.
- **Repo.** `app.json` has no `extra.eas.projectId`, no `expo-notifications`
  plugin entry and no bundle identifiers (slice 2's #29/#30 set
  `ios.bundleIdentifier` / `android.package`; slice 2 is deferred); there is
  no `eas.json`; `.env.example` has no `EXPO_ACCESS_TOKEN`; `vercel.json`
  has no crons yet (#33 adds two); `server/test/harness.ts`'s `asUser` mocks
  a session whose id exists in no table; `src/lib/reminders.ts` schedules
  one repeating DAILY notification with static copy ("Your pacts await their
  seal"), requests permission on every sync, and no-ops on web and Android
  Expo Go through a lazy `require` because the module throws at import
  there; `settings.tsx` owns the toggle and eleven preset times;
  `_layout.tsx` runs the launch and foreground sequences that slice 3
  reorders. Apple keeps at most **64 pending local notifications** per app.
  Local Node is v24.7.0.

---

## Rounds

### Round 1 — the root of the tree

❓ **Q1 — Does the daily reminder become a push at all?** The prompt's plan:
the cron family sends the reminder at each user's local `notificationTime`
and the local notification retires. Facts: slice 7 established that a
per-user local-time send is not schedulable on Hobby (one run per job per
day, fired anywhere in the hour) — a 07:00 reminder would land anywhere in
07:00–07:59 even with a job per UTC hour, and 07:30 would mean nothing; Pro's
`*/15` is a $20/month upgrade for one nudge. The local notification fires at
the exact minute, in the phone's zone, offline, with no token, no
credentials and no cron, and it already exists. What it lacks is honesty:
today it fires on rest days ("Your pacts await their seal" on a Tuesday for
a Mon/Wed/Fri pact), after the user has already sealed, and when no pact is
active — three lies a day for a product built on "honest darkness over
fabricated data". Options: (a) **the reminder stays local and becomes
honest** — the device plans it from the pact cache (only days a seal is
due, skipped once today is sealed, pact-aware copy) and push carries events
only; (b) the reminder becomes a server push (Pro cron, ledger-aware
skipping, no minute precision on Hobby) and the local one retires; (c) both
(the prompt's "offline fallback"), which is the double-delivery problem by
construction.

➡️ (a). Push back on the plan: the "stand-in" is the right implementation of
a reminder, and the server adds nothing a reminder needs — the pact
knowledge the prompt says the sender requires lives in the client cache too.
(b) buys a plan tier to deliver a worse reminder; (c) is two reminders. The
honesty gap is a pure planning function, unit-tested, not infrastructure.

**Owner:** (a). The reminder is the phone's business; the contract speaking
is the server's. No double delivery because there is exactly one reminder.
Slice 7's "either the local notification stays the reminder, or Pro" resolves
to the first, permanently: the sweep cron never grows a reminder, and no
cron ever will.

---

❓ **Q2 — Transport for event pushes: Expo push service or raw FCM/APNs?**
Facts above. Raw means: a Firebase service account with OAuth token minting
per send, one FCM request per message; an APNs `.p8` key (a second Apple key
beside slice 2's Sign in with Apple key, or one key with both services),
HTTP/2, ES256 JWTs on a rotation schedule; two payload dialects; two dead-
token vocabularies (`UNREGISTERED`, `410`); and the client stores two native
token kinds. The Expo service means: one endpoint, one token shape for both
platforms, one credential uploaded once to EAS per platform, tickets and
receipts as the single feedback vocabulary, free, and the token-rotation
plumbing already inside `expo-notifications`. Its costs: an Expo account and
an EAS project id (`eas init` — the app has none; no EAS *Build* is implied,
local `expo run:*` stays), Expo in the delivery path, and a receipts pass.

➡️ Expo push service. For a seven-endpoint app run by one person, one
transport with one feedback model is the proportionate choice; the raw path
is two ops surfaces for a benefit (no third party) the app has not asked for.

**Owner:** Expo push service. The vendor's own SDK for notifications is
already the client; its service is the matching server side. Recorded as the
transport ADR.

---

❓ **Q3 — `expo-server-sdk` or a hand-rolled client?** Facts: the SDK is
ESM-only and requires Node ≥ 22.12; the server is CommonJS-compiled
TypeScript (no `package.json#type`), run by `tsx` locally and Vercel's Node
builder in production, with no `engines.node` pinned. The push API is two
JSON POSTs (`send`, `getReceipts`) with two chunk sizes (100, 1000) and one
optional bearer header. The repo's idiom is hand-rolled clients over `fetch`
(`src/lib/api.ts`; ADR-0008).

➡️ Hand-roll `server/lib/expo-push.ts`: `sendPushMessages(messages)` and
`getPushReceipts(ids)` over global `fetch`, chunked, with `AbortSignal.
timeout(5000)`, the access-token header when configured, and our own minimal
ticket/receipt types. No retries (the row is the record; a lost knock loses
nothing), no gzip. ~80 lines under unit tests with a stubbed `fetch`. The
SDK would add a module-format constraint to resolve on Vercel for retry and
concurrency features the volume does not need.

**Owner:** Hand-rolled. Pin `engines.node` anyway (`>=22`) so Vercel and
local agree on a runtime, but no new dependency.

---

❓ **Q4 — Which rows become pushes, and is anything suppressed?** Slice 8's
hand-off: all nine types are candidates, payload = stored copy; the one class
that "may" be suppressed is the recipient's own in-hand action (the creator's
`pact_completed` from their own seal). Options: (a) all nine, one push per
row, and the *server* suppresses actor rows; (b) all nine, no server
suppression, and the *client* swallows pushes that arrive while the app is
in the foreground — which is the general case of "in hand" (the sealing
creator is foregrounded by definition) and also covers a friend request
arriving while the user is looking at the Friends tab; (c) a subset (breach,
completion, friend request — the prompt's list).

➡️ (b). One rule instead of a per-type list: **every row is pushed once**;
the device decides display by its own state (foreground → no banner, refresh
the cache instead; background → the OS shows it). The server never guesses
which device is in hand; a second device in the background still hears
"Goal reached", which is true.

**Owner:** (b). All nine, no exceptions, no server-side suppression. The
foreground swallow is the display policy (Q14).

---

❓ **Q5 — When does the send happen relative to the row's transaction?**
Binding: the hook is post-commit (a transaction can roll back; a push
cannot). Options: (a) `notify` returns the inserted row; every writer returns
the rows its transaction wrote and calls `deliver(rows)` **after** `db.
transaction` resolves, **awaited** before responding, bounded by the 5 s
timeout, never throwing; (b) the same but fire-and-forget via
`@vercel/functions`' `waitUntil` so the response does not wait; (c) an
outbox table drained by a cron.

➡️ (a). One HTTPS POST of ~100–400 ms added to a mutation the client already
awaits (the friends idiom). (b) adds a dependency whose `waitUntil` is a
no-op locally, so tests and production would behave differently; (c) is a
queue for a knock — infrastructure for a problem the volume does not have.
The cron route aggregates every creator's rows and delivers once at the end
of the run; `POST /pacts/sweep` delivers its own.

**Owner:** (a). Await, bounded, best-effort. If latency ever shows, `waitUntil`
is a one-line lever — recorded, not adopted.

---

❓ **Q6 — Who owns a push token: the user, the session, or a device
installation id?** Facts: sign-out deletes the session row server-side;
password change and deletion delete every session row; the bearer token
maps to one session row for 90 days; the Expo token is stable per install
(the module re-maps rotated native tokens itself). Options: (a) rows keyed
by `user_id` + an installation id the client mints and persists, deleted by
a client `DELETE` at sign-out; (b) rows keyed by the **token** (unique), with
a foreign key to the **session** (`ON DELETE CASCADE`) and to the user; a
repeat `PUT` upserts on the token and moves it to the newest session; the
sender joins live sessions; (c) rows keyed by token with only a user FK.

➡️ (b). "No session, no push" is the invariant wanted: sign-out, password
change, reset and deletion all revoke tokens by cascade with zero client
code, and re-registration on every launch and foreground heals every gap.
No installation id is needed — the token is the device identity. (a) leaks
whenever the sign-out `DELETE` fails; (c) needs the same client `DELETE`.

**Owner:** (b). A push token belongs to a Session. One `PUT` on every
launch and foreground, one `DELETE` for permission revocation, cascades for
everything else.

---

❓ **Q7 — Sequencing.** This slice attaches to `notify`'s rows (#36–#38), the
cron router (#33), `sweepCreator` (#33), the launch/foreground sequence and
the account `remindersEnabled` (slice 3's client sub-issue), the server-side
ledger (#19–#21, for the honest reminder), the deletion cascade (#25), and
slice 2's bundle identifiers (deferred).

➡️ Server work after #36/#37/#33; client push after #38 and slice 3's client
sub-issue; the honest reminder only after #21 and slice 3's flag; bundle ids
are set by whichever of slice 2 and this slice lands first. An owner
provisioning issue (`ready-for-human`) precedes the client push sub-issue.

**Owner:** Agreed; five sub-issues (Q27), the reminder one independent of
push.

### Round 2 — contracts (unblocked by Round 1)

❓ **Q8 — Schema.** `push_tokens`: `token text PRIMARY KEY` (validated
`^Expo(nent)?PushToken\[[^\]]+\]$`), `user_id text NOT NULL` FK → `user`
(cascade), `session_id text NOT NULL` FK → `session` (cascade), `platform`
enum `push_platform('ios','android')`, `created_at`, `updated_at`,
`ticket_id text`, `ticket_at timestamptz` (the latest send's ticket — Q11);
index on `user_id`. No `deleted_at` (a token is live or gone). Hand-written
in `server/db/schema.ts` beside the domain tables; one migration, numbered
at implementation time.

➡️ As stated.

**Owner:** Yes. Referencing the CLI-generated `session` table is no different
from referencing `user`.

---

❓ **Q9 — Routes** (`server/routes/push.ts`, behind the session middleware):
`PUT /push/token { token, platform }` → 401 anonymous; 400 on a malformed
token or platform; `INSERT … ON CONFLICT (token) DO UPDATE SET user_id,
session_id, platform, updated_at = now()`; 200 `{ ok: true }`. `DELETE
/push/token { token }` → 401 anonymous; `DELETE WHERE token = ? AND user_id
= me`; 200 `{ ok: true }` whether or not a row existed (idempotent, reveals
nothing). No GET, no list, no limiter (a person writing their own row).

➡️ As stated.

**Owner:** Yes. Two routes, one file.

---

❓ **Q10 — Registration cadence and permission handling.** Client
(`src/lib/push.ts`): in the launch and foreground sequence, after
`refreshMe` (slice 3), `registerPush()`: no-op on web and Android Expo Go
(the existing `notificationsUnsupported` guard); **one**
`requestPermissionsAsync()` per sequence (immediate when already decided —
the status quo prompt timing, at the first launch after sign-in); if
granted → `getExpoPushTokenAsync({ projectId })` → `PUT`, remembering the
token in the auth store (`pushToken`, persisted); if not granted and a token
is remembered → `DELETE` and forget it — so a user who revokes permission in
OS settings stops being sent to on their next open, and the server never
sends into a *known* void. The permission result is shared with the
reminder sync (Q17) so nothing prompts twice. Settings: when reminders are
on but permission is denied, one honest line — "Notifications are off for
My Pact in your phone's settings." with an *Open settings* link
(`Linking.openSettings()`); no in-app re-prompt (iOS will not show one).
Sign-out: nothing to `DELETE` — the session cascade does it; the client only
forgets `pushToken` and clears the badge.

➡️ As stated.

**Owner:** Yes. Ask once, at launch, as today; never nag; say what is true.

---

❓ **Q11 — Dead tokens.** Facts: `DeviceNotRegistered` can arrive in the
ticket (Expo already knows) or, more often, in the receipt ~15 min later;
receipts live 24 h; the vendor's warning is that providers block apps that
keep sending to dead tokens. Options: (a) tickets only; (b) a `push_tickets`
table drained by a cron; (c) **the latest ticket per token** stored on the
`push_tokens` row (`ticket_id`, `ticket_at`) and one daily cron route,
`GET /api/cron/push-receipts` (ADR-0021 pattern: `bearerAuth` on
`CRON_SECRET`, mounted with the sweep route), that fetches receipts for
tokens whose ticket is older than 15 minutes, in chunks of 1000: a
`DeviceNotRegistered` receipt deletes the row; `ok`, a missing receipt
(expired or never checked) or any other error clears the ticket — with
`InvalidCredentials` / `MismatchSenderId` logged loudly; response
`{ ranAt, durationMs, checked, pruned, failed }`, 200/500 as the sweep.
Ticket-level `DeviceNotRegistered` deletes the row at send time in all
options.

➡️ (c). A dead token fails *every* send, so checking only its latest ticket
catches it within a day; no ticket table, no queue. One `vercel.json` line
(`0 5 * * *`).

**Owner:** (c). A daily pass with `0 5 * * *`; a second job is a line if the
24-hour window ever bites. Nothing is retried; the inbox row is the record.

---

❓ **Q12 — Payload.** Per (row, token): `to`, `title` and `body` verbatim from
the row, `data: { id, type, pactId, friendId }`, `sound: 'default'`,
`channelId: 'events'` (Android), `badge` (Q13). No `ttl`, no `priority`
(Expo's per-platform defaults), no `categoryId`, no rich content. Well under
4 KiB.

➡️ As stated. A sound for the contract speaking; the OS lets anyone mute it.

**Owner:** Yes.

---

❓ **Q13 — The app-icon badge.** ADR-0024: the badge "should mirror the same
derived number, never a server count" — unread among the newest 100. Options:
(a) no badge; (b) client-set only (`setBadgeCountAsync(unread)` after every
cache change), pushes carry no `badge` — so the icon never moves while the
app is closed; (c) **one rule on both sides**: the server computes "unread
among the caller's newest 100" at send time (`SELECT count(*) FROM (SELECT
read_at FROM notifications WHERE user_id = ? ORDER BY sent_at DESC, id DESC
LIMIT 100) w WHERE read_at IS NULL` — the row just written is in the
window) and puts it in `badge`; the client mirrors the identical rule from
its cache after every `refreshNotifications`, `markRead`, `markAllRead`, and
sets 0 on sign-out.

➡️ (c). It is not "a server count" in ADR-0024's sense (a count over all
rows that could disagree with the window); it is the window rule evaluated
where the number is needed, and the two agree whenever the cache is fresh.
(b) is a badge that lies by omission.

**Owner:** (c). iOS shows the number; Android launchers do what they do.

---

❓ **Q14 — Foreground policy, received listener, tap routing.** Handler
(foreground only): `shouldShowBanner: false, shouldShowList: false,
shouldPlaySound: false, shouldSetBadge: false` — the app is the surface when
it is open. `addNotificationReceivedListener` → `refreshNotifications()` and,
by type, `refreshFriends()` (friend events) or `refreshPacts()` (pact
events) — push becomes the real-time trigger ADR-0011/0024 reserved for it.
Tap (`addNotificationResponseReceivedListener`; cold start via
`getLastNotificationResponseAsync`, once per response id): `markRead(data.
id)` (optimistic + POST, as the inbox does) then route through **one** pure
rule shared with the inbox — `destinationFor({ type, pactId })` in slice 8's
`src/lib/notifications.ts`: friend events → Friends tab; `pact_proposed` →
Pacts tab; other pact events → `/pact/:id`; the inbox `Row` adopts the same
function. The foreground refresh sequence already runs on `AppState` →
`active`, so a tap needs no extra refresh. All of it behind the lazy loader,
in `src/lib/notifications-native.ts` (`loadNotifications`,
`notificationsUnsupported`, the handler, Android channels), which
`reminders.ts` and `push.ts` share.

➡️ As stated.

**Owner:** Yes. One routing rule, two entry points.

---

❓ **Q15 — The honest reminder plan** (`src/lib/reminder-plan.ts`, pure,
RN-free, unit-tested): `planReminders({ pacts, checkIns, meId,
notificationTime, remindersEnabled, now, horizonDays = 14 })` → `{ date,
title, body }[]`. A day is planned iff at least one **active pact I
created** is *due* on it — frequency: the weekday is in `daysOfWeek` and the
date is in term; goal: any date in term (a nudge to log, never an owed day —
CONTEXT.md's Due day is unchanged) — and, for today, only if
`notificationTime` has not passed and at least one due pact has **no
check-in dated today** (a seal or an adopted miss both end the nudge). Off
→ empty. Keepers are never reminded. Copy: one pact → "“{title}” awaits
its seal"; several → "{n} pacts await their seal"; body unchanged ("A
witnessed habit is a kept habit. Check in before midnight."). Fourteen
one-off `date` triggers at the local wall-clock time (well inside iOS's 64),
identifiers `mypact-reminder-<date>`, `channelId: 'reminders'`, silent as
today.

➡️ As stated. A user who does not open the app for two weeks stops being
reminded — and is being pushed about their misses by the cron instead, which
is the honest signal for someone who has stopped.

**Owner:** Yes. A reminder that can lie is worse than none; this one cannot.

---

❓ **Q16 — Reminder sync triggers and identifiers.** `syncReminders(input)`
in `src/lib/reminders.ts` (takes state; imports no store, so `use-store` may
call it): cancel every scheduled notification whose identifier starts with
`mypact-reminder-`, then schedule the plan. Runs: at the end of the launch
and foreground sequence (after `runSweep` → `refreshPacts`, so the ledger is
current), after a successful seal (`checkIn` adopts the server row, then
re-plans — today's nudge disappears the moment the last due pact is sealed),
after a profile save that touches `remindersEnabled` or `notificationTime`
(slice 3's `updateProfile` success path), and `cancelReminders()` on
sign-out. The permission result comes from Q10's single request.

➡️ As stated. At most fourteen schedule calls, milliseconds each.

**Owner:** Yes.

---

❓ **Q17 — Channels and permission options.** Android: two channels created
once at startup — `events` ("Pact events", importance DEFAULT) and
`reminders` ("Daily reminder", importance DEFAULT) — so Android users can
silence one without the other in OS settings, which is exactly ADR-0027's
"the OS permission is the blanket switch" with finer grain for free. iOS:
the standard request (alert + badge + sound); no provisional authorization
(quiet delivery would hide the contract speaking).

➡️ As stated.

**Owner:** Yes.

---

❓ **Q18 — Config, env, security.** `app.json`: `extra.eas.projectId` (from
`eas init` — an Expo account, no EAS Build), the `expo-notifications` plugin
with an Android small icon (white-on-transparent, generated by
`scripts/generate-icons.mjs` beside the app icon) and `color` from the
tokens, `android.googleServicesFile: "./google-services.json"` (committed —
it identifies the Firebase project and is package-bound; not a secret),
`ios.bundleIdentifier` / `android.package` if slice 2 has not set them.
Server: enable **enhanced push security** on the EAS project and read
`EXPO_ACCESS_TOKEN` through `required()` — production boots fail without it
(the ADR-0004 rule), dev falls back to sending unauthenticated (a dev build
against a LAN API still delivers real pushes when the token is in
`.env.local`). `.env.example` gains it; `vercel.json` gains the receipts
cron; `package.json` gains `engines.node`.

➡️ As stated.

**Owner:** Yes. Leaked tokens are the vendor's stated risk; the header is
one line.

---

❓ **Q19 — Web.** Expo's service does not deliver to web; web is a preview
surface (ADR-0017/0018); the local reminder and the badge already no-op
there. Options: web push via VAPID + a service worker + a hosted HTTPS site
and a second sender; or nothing.

➡️ Nothing, and not "later" either — the trigger would be web becoming a
product surface with a host, which the ADRs already name as the trigger for
every other web investment.

**Owner:** Nothing. The inbox works on web; that is the web story.

### Round 3 — the periphery (unblocked by Round 2)

❓ **Q20 — Multi-device and the offline sign-out.** Two phones each register
a token under their own session; both are knocked; both plan their own
reminder — the phone that was not opened may still nudge for a pact sealed
on the other (stale plan). A sign-out while offline leaves the session and
its token on the server until the next sign-in on that phone (the `PUT`
moves the token to the new session) or the session's expiry.

➡️ Accept both. The stale-plan case is bounded by the fourteen-day horizon
and the next open; the offline sign-out is the same bound ADR-0017 already
accepts for the session itself.

**Owner:** Accepted, recorded.

---

❓ **Q21 — Deleted accounts and tombstone recipients.** Deletion hard-deletes
sessions (ADR-0016 step 4) → push rows cascade; nothing to add to the
deletion statement (slice 8's hand-off asked for token removal there — the
FK makes it automatic). Rows written to an anonymized keeper (ADR-0023
consequence) find no live session and no token — `deliver` sends nothing.

➡️ Nothing to build.

**Owner:** Nothing.

---

❓ **Q22 — Scale and rate limits.** Tens of users; the sweep's worst run is
a few hundred rows → a handful of 100-message chunks, nowhere near 600/s.
`MessageRateExceeded` is logged, never retried; `MessageTooBig` cannot occur
with stored copy.

➡️ Chunking is the only concession.

**Owner:** Agreed.

---

❓ **Q23 — Sweep and cron integration.** `sweepCreator` returns the rows it
wrote (`{ newMisses, settled, notifications }`); `POST /pacts/sweep` calls
`deliver` on them before responding (the creator's other devices hear; the
device that knocked swallows in the foreground); the cron route collects
every creator's rows and delivers once, after the loop, and its summary
gains `pushed` (messages accepted by Expo). Nothing else in
`server/routes/cron.ts` changes; the receipts route joins it.

➡️ As stated.

**Owner:** Yes.

---

❓ **Q24 — Dev loop and manual verification.** Push needs a dev build:
`npx expo run:ios --device` on a physical iPhone, or the simulator on
Xcode 14+ / macOS 13 / iOS 16+; `npx expo run:android` on an emulator with
Google Play services. Expo Go keeps working for everything else, including
the local reminder. Manual (CLAUDE.md loop, two accounts, one dev build +
one Expo Go/web session): A requests B → B's phone shows the push in the
background; foregrounded, B sees only the bell move; tap → Friends tab, row
read; A names B keeper → push → tap → detail; backdate a due day by SQL,
`curl` the sweep cron → both phones knocked, badge = unread; deny
permission in OS settings, reopen → `push_tokens` row gone and the Settings
hint shows; `curl -H "Authorization: Bearer <CRON_SECRET>" …/api/cron/
push-receipts` → counts; uninstall the app on one phone, send, run the
receipts route the next day → row pruned. Reminder: a Mon/Wed/Fri pact
schedules no Tuesday nudge (`getAllScheduledNotificationsAsync`); seal
today → today's nudge disappears.

➡️ As stated.

**Owner:** Yes.

---

❓ **Q25 — Tests.** Route tests over local Postgres with `fetch` to
`exp.host` stubbed (`vi.stubGlobal('fetch', …)` — every exp.host call
recorded), pure helpers under unit tests, the harness gaining `seedSession(
user)` (a real `session` row; users cascade it on cleanup) and `asUser(u,
session)`.

- `server/routes/push.test.ts`: 401 ×2; 400 for a malformed token and an
  unknown platform; `PUT` inserts under the caller's session; a repeat `PUT`
  keeps one row and bumps `updated_at`; the same token `PUT` from another
  user's session moves it (one row, new owner); `DELETE` own → 200 and gone;
  `DELETE` unknown or another user's → 200 and untouched.
- `server/lib/expo-push.test.ts`: chunks of 100 / 1000; the bearer header
  present iff configured; timeout → a typed error; malformed body → error;
  tickets returned in order.
- `server/lib/push.test.ts` (pure `messagesFor` + `deliver` with stubbed
  fetch): one message per (row, live token) with the row's copy, `data`,
  `sound`, `channelId`, `badge` = the window rule; a recipient without tokens
  → no request; an expired session's token skipped; a ticket
  `DeviceNotRegistered` deletes the row; an `ok` ticket stores its id;
  exp.host 500 / timeout → resolves, rows untouched.
- Writers, in the existing suites (`friends.test.ts`, `pacts.test.ts`, the
  sweep and cron suites): with B holding a token, each writer that writes B
  a row produces exactly one exp.host message carrying that row's title;
  refusals and severances (decline, withdraw, remove, block, unblock)
  produce no request; the duplicate cron run produces none; the cron summary's
  `pushed` matches; the sweep route pushes the creator's own rows.
- `server/routes/cron.test.ts` additions for `push-receipts`: 401 / 400 as
  the sweep; a token with a 20-minute-old ticket is checked, a 5-minute-old
  one is not; `DeviceNotRegistered` prunes; `ok` and a missing receipt clear
  the ticket; `InvalidCredentials` is counted in `failed` and the run is 500.
- `src/lib/reminder-plan.test.ts`: off → empty; no active created pacts →
  empty; rest days skipped; today skipped once every due pact has a check-in
  today; today skipped when the time has passed; a goal pact plans every day
  in term; a kept pact plans nothing; the term end bounds the plan; the
  horizon caps at fourteen; copy singular / plural.
- `src/lib/notifications.test.ts` (slice 8's file) gains `destinationFor`
  for all nine types and a missing `pactId`.
- `users.test.ts` (#25): the deleted user's tokens are gone (cascade).

➡️ Yes.

**Owner:** Yes.

---

❓ **Q26 — Docs and copy.** README "Notifications": pushes for the nine
events via the Expo push service, tokens per session, the daily reminder
stays local and only nudges on days a seal is due; "Backend status": push
live, nothing remains device-local; "Structure": `server/routes/push.ts`,
`server/lib/{push,expo-push}.ts`, `src/lib/{push,reminder-plan,
notifications-native}.ts`. `docs/backend-setup.md`: a "Push" section — the
owner checklist (Expo account, `eas init`, Firebase project + FCM V1
service-account upload + `google-services.json`, APNs key via `eas
credentials`, enhanced push security + `EXPO_ACCESS_TOKEN`), the dev-build
loop, the receipts cron and its `curl`; "Not wired yet" is deleted (nothing
is left). CLAUDE.md: the "What this is" paragraph loses its last
device-local clause and gains one sentence (push rides the Expo service,
sent after commit from `deliver`; the reminder is local and planned from the
cache); the `reminders.ts` header comment is rewritten for the shared lazy
loader. Settings copy: "A nudge at {time} on days a seal is due." and the
permission hint (Q10). `schema.ts` comment on `push_tokens` (belongs to a
session).

➡️ All of it, in the same PRs as the code.

**Owner:** Yes.

---

❓ **Q27 — Sub-issue split.** A: **server — tokens and the Expo client**
(`push_tokens` + migration, `PUT/DELETE /push/token`, `server/lib/expo-push.
ts`, `server/lib/push.ts` with `messagesFor` + `deliver`, `EXPO_ACCESS_TOKEN`,
`engines.node`, harness `seedSession`, tests; blocked by #36 for the row
type). B: **server — delivery wiring and the receipts cron** (`notify`
returns its row; every writer returns rows and calls `deliver`;
`sweepCreator`'s return; the cron aggregate + `pushed`; `GET /api/cron/
push-receipts`; `vercel.json`; backend-setup docs; writer and cron tests;
blocked by A, #37, #33). C: **client — push** (`notifications-native.ts`,
`push.ts`, auth-store `pushToken`, api functions, launch/foreground
registration, handler + listeners + `destinationFor`, badge mirror,
channels, `app.json` config, Settings hint, README/CLAUDE.md; blocked by A,
#38, slice 3's client sub-issue, E). D: **client — the honest reminder**
(`reminder-plan.ts` + tests, `syncReminders`, triggers, Settings copy;
blocked by #21 and slice 3's client sub-issue; independent of push).
E: **owner — provisioning** (`ready-for-human`: Expo account + `eas init`,
Firebase + FCM V1 key + `google-services.json`, Apple Developer + APNs key,
enhanced push security + the token on Vercel and in `.env.local`, bundle ids
if slice 2 has not landed).

➡️ Five, as listed.

**Owner:** Agreed.

---

❓ **Q28 — ADR set and glossary.** Three drafts: the transport and token
lifecycle (ADR-0028); the
delivery semantics — a push is a knock after commit, foreground swallow,
one routing rule, the badge rule, never a reminder
(ADR-0029); the reminder staying local and
honest (ADR-0030). CONTEXT.md gains **Push** and
**Push token** under Notifications; **Reminder** (Notifications) is amended
to the honest plan and "never a push"; **Daily reminder** (Account) loses
"and, later, the push sender".

➡️ Three.

**Owner:** Three.

### Round 4 — frontier check

❓ **Q29 — A row written to the actor, read on another device.** The
creator seals on the phone (foreground → swallowed) and their tablet, in the
background, shows "Goal reached. Pact sealed."

➡️ True and fine; the swallow is per device.

**Owner:** Fine.

---

❓ **Q30 — A shared phone.** A signs out online → session gone → token gone;
B signs in → `PUT` registers the same token under B's session. A signs out
offline → Q20's bound; B's sign-in moves the token regardless.

➡️ Covered by `ON CONFLICT (token)`.

**Owner:** Fine.

---

❓ **Q31 — Password change and reset revoke sessions.** Every token of the
user cascades away, including the device that changed the password; its
next launch or foreground re-registers. Slice 3's change-password sheet
adopts a new bearer token — it may call `registerPush()` right after, or
wait for the next foreground; either is within the accepted gap.

➡️ Call it after the token swap (one line) — hand-off to slice 3.

**Owner:** Yes.

---

❓ **Q32 — `daily_reminder` in the enum.** Unused forever: the reminder is
neither a row (ADR-0024) nor a push (this slice).

➡️ Stays documented as unused.

**Owner:** Yes.

---

❓ **Q33 — An opt-out for event pushes (`eventPushEnabled`)?** ADR-0027 left
it to this slice under its own name. Facts: the OS permission and, on
Android, the `events` channel already give silence; no user has asked.

➡️ No field. Revisit when a user asks; the field is one PATCH key and one
`WHERE` clause in `deliver` when it comes.

**Owner:** No field.

---

❓ **Q34 — Provisional (quiet) iOS authorization to avoid the prompt?**

➡️ No — quiet delivery would hide the contract speaking; the prompt stays,
once, at launch.

**Owner:** No.

Frontier empty.

---

## Decisions

1. **The daily reminder stays a local notification** and becomes honest:
   the device plans it from the pact cache; push carries events only. No
   reminder push, no reminder cron, no Pro plan; double delivery is
   impossible by construction. The prompt's "local notification retires"
   and "the cron family sends the reminder" are withdrawn.
2. **Transport: the Expo push service.** No raw FCM/APNs.
3. **A hand-rolled client** (`server/lib/expo-push.ts`) over `fetch`:
   `sendPushMessages` (chunks of 100), `getPushReceipts` (chunks of 1000),
   `AbortSignal.timeout(5000)`, no retries, no gzip; `expo-server-sdk` is
   not adopted (ESM-only, Node ≥ 22.12). `package.json` pins
   `engines.node: ">=22"`.
4. **Enhanced push security on**; `EXPO_ACCESS_TOKEN` via `required()` —
   production fails to boot without it, dev sends unauthenticated unless
   set in `.env.local`.
5. **Every notification row is pushed, once** — all nine types, both
   recipients of record events; no server-side suppression of actor rows.
6. **After commit, awaited, best-effort.** `notify` returns its row; every
   writer returns the rows its transaction wrote and calls `deliver(rows)`
   after the transaction resolves, before responding; `deliver` never
   throws. The cron route aggregates and delivers once per run; `POST
   /pacts/sweep` delivers its own. `waitUntil` recorded as a lever, not
   adopted; no outbox.
7. **A push token belongs to a session.** `push_tokens(token PK, user_id FK
   cascade, session_id FK cascade, platform, created_at, updated_at,
   ticket_id, ticket_at)`; `PUT` upserts on the token and moves it to the
   newest session; sign-out, password change, reset and deletion revoke
   tokens by cascade; the sender joins `session.expires_at > now()`. No
   installation id.
8. **Routes:** `PUT /push/token { token, platform }` (401 / 400 / 200
   `{ ok }`), `DELETE /push/token { token }` (401 / 200 idempotent, own rows
   only). No limiter.
9. **Registration cadence:** launch and foreground after `refreshMe`; one
   permission request per sequence (the status-quo prompt timing); granted
   → `getExpoPushTokenAsync({ projectId })` → `PUT`, token remembered in
   the auth store; not granted with a remembered token → `DELETE` and
   forget. Sign-out only forgets the token and clears the badge.
10. **Permission-denied devices:** never sent to once the app has seen the
    denial; Settings shows "Notifications are off for My Pact in your
    phone's settings." with *Open settings*; no in-app re-prompt; no
    provisional authorization.
11. **Dead tokens:** a `DeviceNotRegistered` ticket deletes the row at send
    time; the latest ticket is stored per token; `GET /api/cron/
    push-receipts` (daily, `0 5 * * *`, `bearerAuth` on `CRON_SECRET`,
    mounted with the sweep route) checks tickets older than 15 minutes in
    chunks of 1000 — `DeviceNotRegistered` prunes, everything else clears
    the ticket, credential errors are logged loudly and fail the run (500).
    Nothing is retried.
12. **Payload:** `to`, the row's `title`/`body` verbatim, `data { id, type,
    pactId, friendId }`, `sound: 'default'`, `channelId: 'events'`,
    `badge`; no `ttl`, `priority`, `categoryId` or rich content.
13. **Badge = unread among the newest 100**, the one rule evaluated on both
    sides: the server at send time (window query) into `badge`; the client
    after every `refreshNotifications` / `markRead` / `markAllRead`, 0 on
    sign-out.
14. **Foreground policy:** the handler shows nothing (no banner, list,
    sound or badge) while the app is running; the received listener
    refreshes notifications and the graph by type. Push is the real-time
    trigger ADR-0011/0024 reserved.
15. **Tap routing:** `markRead(id)` then one pure `destinationFor({ type,
    pactId })` in `src/lib/notifications.ts`, shared by the inbox row and
    the push tap; cold starts via `getLastNotificationResponseAsync`, once
    per response.
16. **One lazy native module** (`src/lib/notifications-native.ts`: loader,
    unsupported guard, handler, Android channels `events` and `reminders`)
    shared by `reminders.ts` and `push.ts`.
17. **The honest reminder plan** (`src/lib/reminder-plan.ts`, pure): the
    next fourteen days, each planned iff an active pact I created is due
    (frequency weekday in term; goal any day in term); today only if the
    time has not passed and a due pact has no check-in today; off → empty;
    keepers never; copy "“{title}” awaits its seal" / "{n} pacts await
    their seal", body unchanged; one-off `date` triggers, identifiers
    `mypact-reminder-<date>`, channel `reminders`, silent.
18. **Reminder sync** at the end of the launch/foreground sequence, after a
    successful seal, after a profile save touching the flag or the time;
    cancel on sign-out; the permission result shared with registration.
19. **`remindersEnabled` is read by devices only** in this slice; no server
    sender exists. No `eventPushEnabled` field (revisit when a user asks).
20. **Web:** no push, no reminder, no badge; web push not planned.
21. **Config:** `extra.eas.projectId`, the `expo-notifications` plugin
    (generated small icon, token colour), `android.googleServicesFile`
    (committed), bundle ids with slice 2 or here, `.env.example`
    `EXPO_ACCESS_TOKEN`, `vercel.json` receipts cron, `engines.node`.
22. **Dev loop:** dev builds on a device or a supported simulator/emulator;
    Expo Go for everything but push; `curl` for the receipts route.
23. **Accepted bounds:** a stale reminder on an unopened second device; an
    offline sign-out's session and token until the next sign-in there or
    expiry; the re-registration gap after a password change.
24. **Deleted accounts and tombstones:** sessions cascade tokens; nothing
    added to ADR-0016's statement; rows to anonymized keepers find no token.
25. **Scale:** chunking only; `MessageRateExceeded` logged.
26. **Sweep integration:** `sweepCreator` returns `notifications`; the
    sweep route delivers; the cron aggregates and reports `pushed`.
27. **Harness:** `seedSession(user)` + `asUser(u, session)`.
28. **Tests** as in Q25.
29. **Docs and copy** as in Q26.
30. **Five sub-issues:** A server tokens + client lib; B delivery wiring +
    receipts cron; C client push; D client honest reminder; E owner
    provisioning (`ready-for-human`).
31. **Three ADRs;** glossary gains Push and Push token; Reminder and Daily
    reminder amended.
32. Actor rows reaching a background second device are fine; a shared phone
    is covered by `ON CONFLICT (token)`; slice 3's change-password sheet
    calls `registerPush()` after adopting the new bearer token.
33. `daily_reminder` stays in the enum, unused forever.

ADR-0027 is **fulfilled** (the flag's one meaning is honoured; no server
reads it yet). ADR-0024's badge consequence is **fulfilled** by the window
rule. ADR-0021's "reminders need Pro" clause is **superseded in effect**: no
reminder is ever scheduled server-side, on any plan. ADR-0016 needs no
amendment (tokens cascade with sessions).

---

## Proposed ADRs

Three durable decisions earn ADRs. Each is also written as
`docs/adr/draft-9-<slug>.md`; numbers were assigned by the integrator (ADR-0028–0030).

### ADR-0028 — `docs/adr/0028-push-rides-the-expo-service-on-session-tokens.md`

```markdown
# ADR 0028: Push rides the Expo push service through one hand-rolled client; a push token belongs to a session; dead tokens are pruned from tickets and a daily receipts cron; no web push

Date: 2026-09-14
Status: accepted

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
```

### ADR-0029 — `docs/adr/0029-a-push-is-a-knock-after-commit.md`

```markdown
# ADR 0029: A push is a knock, not a record — every notification row is pushed once after its transaction commits, awaited and best-effort; the app shows nothing in the foreground; one routing rule serves inbox and push; the badge is the inbox window's unread count on both sides; the reminder is never a push

Date: 2026-09-14
Status: accepted
Fulfils ADR-0024's badge consequence and ADR-0011's "push is the only future real-time trigger".

## Context

ADR-0023 fixed nine server-written notification events with copy stored on
the row and handed this slice the send: "the hook belongs after commit,
never inside the transaction" — a transaction can roll back, a push cannot.
It also named one class a push might suppress: rows the recipient's own
in-hand action produced (the creator's `pact_completed` from their own
seal). ADR-0024 asked the app-icon badge to mirror the client-derived unread
count of the inbox window "never a server count", and ADR-0011/0024 reserved
push as the only real-time refresh trigger. Facts that shaped the design:
`expo-notifications`' handler decides display only for notifications that
arrive while the app is running (the OS shows background pushes itself),
and `@vercel/functions`' `waitUntil` is a silent no-op outside Vercel's
runtime, so a fire-and-forget send would behave differently in tests and in
production.

## Decision

- **Every notification row is pushed, once.** All nine types, both
  recipients of record events, no exceptions and no server-side
  suppression: the server never guesses which device is in hand.
- **After commit, awaited, best-effort.** `notify` returns the row it
  inserted; every writer returns the rows its transaction wrote and calls
  `deliver(rows)` after the transaction resolves and before responding.
  `deliver` selects the recipients' live tokens, builds one message per
  (row, token), sends in chunks, applies tickets (`DeviceNotRegistered` →
  delete the token; `ok` → store the ticket), and never throws — a failed
  or timed-out knock loses nothing, because the row is the record. The cron
  route collects every creator's rows and delivers once after its loop;
  `POST /pacts/sweep` delivers its own. No outbox; `waitUntil` is a
  recorded lever, not adopted.
- **Payload:** the row's `title` and `body` verbatim, `data { id, type,
  pactId, friendId }`, `sound: 'default'`, `channelId: 'events'`, `badge`.
  Nothing else.
- **The badge is the inbox window's unread count** — "unread among the
  caller's newest 100" — computed by the same rule wherever it is needed:
  the server at send time (a bounded window query that includes the row
  just written), the client after every notifications refresh and read
  mark, and 0 at sign-out. It is not a count over all rows; the two sides
  agree whenever the cache is fresh.
- **Foreground policy:** while the app is running, the handler shows no
  banner, no list entry, no sound and no badge; the received listener
  refreshes the notifications cache and, by type, the friends or pacts
  graph. The app is the surface when it is open. The in-hand actor is
  thereby covered by a general rule; a second device in the background
  still hears "Goal reached", which is true.
- **One routing rule.** A tap marks the row read and routes through
  `destinationFor({ type, pactId })` — friend events → Friends tab,
  `pact_proposed` → Pacts tab, other pact events → `/pact/:id` — the same
  pure function the inbox row uses; cold starts read the last response
  once. Android gets two channels, `events` and `reminders`, so either can
  be silenced in OS settings; iOS asks the standard permission once, at
  launch, never provisionally.
- **The daily reminder is never a push** (ADR-0024: never a row). No
  opt-out field for event pushes exists — the OS permission and the
  `events` channel are the switches (ADR-0027) — and `daily_reminder` stays
  in the enum unused.

## Considered options

- **Suppress actor rows server-side.** Rejected: a per-type list that
  guesses which device is in hand; the foreground swallow is one rule.
- **Push a subset (breach, completion, friend request).** Rejected: a
  keeper being named, a proposal and a voided contract are exactly what a
  witness should hear at once.
- **Fire-and-forget or `waitUntil`.** Rejected for now: one POST of a few
  hundred milliseconds on a mutation the client already awaits, and the
  lever behaves differently locally.
- **An outbox drained by a cron.** Rejected: a queue for a knock.
- **A client-only badge.** Rejected: an icon that never moves while the
  app is closed lies by omission.
- **An `eventPushEnabled` field now.** Rejected: nobody has asked; one PATCH
  key and one `WHERE` clause when someone does.

## Consequences

- Push is the real-time trigger ADR-0011 and ADR-0024 reserved; nothing
  polls.
- Mutations that write rows gain the send's latency, bounded by a five-
  second timeout; the writer tests assert one message per row with the
  row's copy and silence for refusals and severances.
- The cron summary reports `pushed`; a duplicate run pushes nothing because
  it writes nothing (ADR-0021/0023).
```

### ADR-0030 — `docs/adr/0030-the-reminder-stays-local.md`

```markdown
# ADR 0030: The daily reminder stays a local notification, planned honestly by the device — only on days a seal is due, gone once the day is sealed, pact-aware — and is never a push, a row or a cron

Date: 2026-09-14
Status: accepted
Fulfils ADR-0027 (the flag's one meaning) and ADR-0024 (no reminder row); supersedes ADR-0021's "local-time reminders need Pro" in effect — no reminder is scheduled server-side on any plan.

## Context

The plan was to retire the local reminder and have the cron family push it
at each user's `notificationTime`. The facts argue the other way. Vercel
Hobby runs a job once a day anywhere inside its UTC hour (ADR-0021), so a
server reminder cannot hit a minute — a 07:00 nudge would arrive anywhere in
the hour and the 07:30 preset would mean nothing — and Pro's `*/15` is a
plan upgrade for one nudge. The local notification already fires at the
exact minute in the phone's own zone, offline, with no token, no credential
and no cron. What it lacks is honesty: the repeating DAILY trigger fires on
rest days ("Your pacts await their seal" on a Tuesday for a Mon/Wed/Fri
pact), after the user has sealed, and with no active pact at all — a
fabricated nudge in a product that refuses fabricated data. The pact
knowledge the sender needs is in the client cache since ADR-0012 made the
ledger server-replaced; a one-off `date` trigger exists; Apple keeps 64
pending local notifications per app; Android restores scheduled
notifications after a reboot.

## Decision

- **The reminder is local, and honest.** A pure `planReminders` (in
  `src/lib/reminder-plan.ts`, unit-tested) plans the next fourteen days:
  a day is planned iff at least one active pact the user created is due on
  it — for a frequency pact a weekday in `daysOfWeek` inside the term, for a
  goal pact any day inside the term (a nudge to log, never an owed day; the
  Due day definition is unchanged) — and today only if `notificationTime`
  has not passed and at least one due pact has no check-in dated today (a
  seal or an adopted miss both end the nudge). Off → nothing. Keepers are
  never reminded. Copy names the pact: "“{title}” awaits its seal", or "{n}
  pacts await their seal"; the body stays. One-off `date` triggers at the
  local wall-clock time, identifiers `mypact-reminder-<date>`, the
  `reminders` channel, silent.
- **When it is re-planned:** at the end of the launch and foreground
  sequence (after the sweep trigger and the refresh, so the ledger is
  current), after a successful seal (today's nudge disappears the moment the
  last due pact is sealed), after a profile save that touches the flag or
  the time; cancelled at sign-out. The permission result is the one push
  registration obtained; nothing prompts twice.
- **Never a push, never a row, never a cron.** No server reads
  `remindersEnabled` in this slice; the flag keeps every device agreeing and
  stays the account's intent (ADR-0027). The sweep cron does not grow a
  reminder and no cron ever will; `daily_reminder` stays unused in the enum.
- **Web** has no reminder (no local notifications); the Settings toggle
  reads "A nudge at {time} on days a seal is due." and states a denied OS
  permission honestly.

## Considered options

- **A server push reminder on Hobby** (a daily job per UTC hour, or the
  sweep cron). Rejected: hour-level jitter makes the preset times a
  fiction, and the sweep is not a reminder scheduler (ADR-0021).
- **A Pro `*/15` reminder job.** Rejected: a plan tier to deliver a worse
  reminder than the phone already gives.
- **Both, local as an offline fallback.** Rejected: two reminders is the
  double-delivery problem, and the local one alone needs no fallback.
- **Keep the repeating DAILY trigger with static copy.** Rejected: three
  lies a day.

## Consequences

- A user who does not open the app for two weeks stops being reminded and
  is instead pushed about their misses by the cron (ADR-0021/0023) — the
  honest signal for someone who has stopped.
- A second device that was not opened may still nudge for a pact sealed on
  the first; bounded by the horizon and the next open. Accepted.
- On Android 12+ without the exact-alarm permission the trigger is inexact
  (the module falls back to `setAndAllowWhileIdle`), exactly as the DAILY
  trigger is today.
- `src/lib/reminders.ts` keeps its name; the shared lazy loader moves to
  `src/lib/notifications-native.ts` so `push.ts` can use it.
```

---

## CONTEXT.md additions

Add to `## Notifications` (after **Reminder**):

```markdown
**Push**:
A Notification's knock on a signed-in device: the row's title and body,
sent once through the Expo push service after the row's transaction
commits, to every Push token of the recipient's live Sessions. A knock,
not a record — nothing is stored for it, a lost knock loses nothing, and
the row is what the Inbox shows. An open app swallows the knock and
refreshes instead. _Avoid_: "push notification" for the stored row (that is
the Notification); "alert".

**Push token**:
The Expo push token a signed-in device registers on every launch and
foreground. It belongs to the device's Session — sign-out, password change,
reset and account deletion take it with them — and is pruned when Expo
reports the device gone. A device that has refused notifications holds
none. _Avoid_: "device token" (the native FCM/APNs token, which the app
never stores), "subscription".
```

Amend **Reminder** (`## Notifications`):

```markdown
**Reminder**:
The daily local notification at the user's notification time, planned by
the device from its pact cache: only on days a seal is due on a pact the
user created, gone the moment the day is sealed, naming the pact. A nudge
to act, not an event about the record — it never becomes an Inbox row and
is never a Push. _Avoid_: "notification" without the qualifier; "push
reminder".
```

Amend **Daily reminder** (`## Account`) — drop the push-sender clause:

```markdown
**Daily reminder**:
The one nudge a user opts into — at their `notificationTime`, in their
Timezone — held on the account as `remindersEnabled` so every device agrees.
Each signed-in device plans it (see Reminder); no server sends it. Off
silences only this nudge: notices about misses, settlements, requests and
proposals are the contract speaking, not reminders. _Avoid_:
"notifications" for the toggle; "reminder" for an accountability notice.
```

Existing entries stand. Optional edit to **Session** (Account): append
"A session's Push token dies with it."

---

## PRD draft

**Title:** PRD: reminders & push — the Expo push service for the nine
notification events, session-owned push tokens, post-commit delivery, and
the daily reminder kept local and made honest (slice 9)

**Body:**

PRD from the 2026-09-14 grilling session on slice 9 (see
`docs/grill-outcomes/9-reminders-push.md` for the full record). Durable
decisions are recorded in
ADR-0028 (transport, the
hand-rolled client, tokens owned by sessions, dead-token pruning, no web
push), ADR-0029 (every row pushed once after
commit, awaited and best-effort; the foreground swallow; one routing rule;
the badge window rule; never a reminder — fulfils ADR-0024's badge
consequence and ADR-0011's real-time trigger) and
ADR-0030 (the honest local reminder — fulfils
ADR-0027 and ADR-0024, supersedes ADR-0021's "reminders need Pro" in
effect); vocabulary in `CONTEXT.md` (Push, Push token; Reminder and Daily
reminder amended). Builds on ADR-0016/0017/0021/0023/0024/0026/0027 and on
issues #33, #36–#38 and slice 3's client sub-issue, which must land first as
noted per sub-issue.

### Problem Statement

Notifications are about to become real server rows (slice 8) that nobody
hears about unless they open the app: a keeper is told of a miss only when
they next look, a friend request waits in a tab, and the "real-time trigger"
every discovery ADR reserved for push does not exist. The only notification
that reaches a closed app is the daily reminder — one repeating local
notification with static copy that fires on rest days, after the user has
already sealed, and when no pact is active: three fabricated nudges a day in
a product that refuses fabricated data. There is no token table, no sender,
no receipts, no answer to permission revocation, and the plan on file
(retire the local reminder; have the cron push it at each user's local
time) cannot work on the plan the app runs on — Hobby fires a job anywhere
inside an hour.

### Solution

Push rides the Expo push service. Every notification row slice 8 writes is
pushed once, after its transaction commits, with the row's stored copy and
routing data, from one `deliver` call that never throws — the row is the
record, the push is a knock. Push tokens belong to sessions: one `PUT` on
every launch and foreground registers the device under its session; sign-
out, password change, reset and deletion revoke tokens by cascade; a device
that finds notifications denied deletes its own token; dead tokens are
pruned from send tickets and a daily receipts cron. On the device, an open
app swallows pushes and refreshes; a tap marks the row read and routes
through the inbox's own rule; the icon badge is the inbox window's unread
count on both sides. The daily reminder stays local and becomes honest: the
device plans the next fourteen days from its pact cache — only days a seal
is due, gone once today is sealed, naming the pact — and no server ever
sends a reminder. Web gets nothing new; the inbox is its story.

### User Stories

1. As a keeper, I want my phone to tell me the moment a pact I witness records a miss, completes, settles, names me or is broken, so that witnessing does not depend on opening the app.
2. As a user, I want a friend request, an acceptance, a proposal and its acceptance to reach my phone as they happen, so that I answer while the other person is still there.
3. As a user with the app open, I want no banner on top of what I am looking at — just the bell and the lists updating — so that the app, not the OS, is the surface when I am in it.
4. As a user tapping a push, I want to land where the inbox row would take me, with the row read, so that the two paths never disagree.
5. As a user, I want the icon badge to equal the bell, so that the number on my home screen is the number in the app.
6. As a user, I want a reminder only on days a seal is due, none once I have sealed, and one that names the pact, so that it never asks me for something I do not owe.
7. As a user who turned reminders off, I want silence from reminders and still to hear from the contract, so that the toggle means what it says (ADR-0027).
8. As a user who refused notifications, I want the app to say so in Settings and never to be sent to in vain, so that the refusal is honoured everywhere.
9. As a user signing out, changing my password or deleting my account, I want that phone to stop receiving my pushes at once, so that a token never outlives its session.
10. As a user with two phones, I want both knocked and each to plan its own reminder, so that neither device is the "real" one.
11. As a user on the web preview, I want the inbox to work and nothing to pretend to push, so that no feature silently fails.
12. As the operator, I want every push to go through one client with one access token, dead tokens pruned automatically, and the whole thing observable from Vercel logs and one cron summary, so that push is not a second ops surface.
13. As the operator, I want production to refuse to boot without the Expo access token, so that a misconfigured deploy fails loudly instead of sending nothing.
14. As a developer, I want the send to be an awaited call with a bounded timeout that tests can stub, so that local and production behave alike.
15. As a developer, I want the reminder plan to be a pure function under unit tests, so that honesty is proven, not hoped.

### Implementation Decisions

**Schema / migration** (`server/db/schema.ts`, hand-written beside the
domain tables; one migration numbered at implementation time).
`push_platform` enum `('ios', 'android')`. `push_tokens`: `token text
PRIMARY KEY`, `user_id text NOT NULL REFERENCES user(id) ON DELETE
CASCADE`, `session_id text NOT NULL REFERENCES session(id) ON DELETE
CASCADE`, `platform push_platform NOT NULL`, `created_at` / `updated_at
timestamptz DEFAULT now() NOT NULL`, `ticket_id text`, `ticket_at
timestamptz`; index `push_tokens_user_idx (user_id)`. Comment: a token
belongs to a session and dies with it; the latest send's ticket rides the
row for the receipts pass. No `deleted_at`.

**Server — `server/env.ts`.** `expoAccessToken: required('EXPO_ACCESS_
TOKEN', '')` (production fails without it; an empty dev value omits the
header). `package.json` gains `"engines": { "node": ">=22" }`.

**Server — `server/lib/expo-push.ts`** (no dependency). Types
`PushMessage { to, title, body, data, sound, channelId, badge }`,
`PushTicket = { status: 'ok'; id: string } | { status: 'error'; message:
string; details?: { error?: string } }`, `PushReceipt` likewise.
`sendPushMessages(messages): Promise<PushTicket[]>` — POST `https://exp.
host/--/api/v2/push/send` in chunks of 100, `Content-Type: application/
json`, `Accept: application/json`, `Authorization: Bearer <token>` when
configured, `signal: AbortSignal.timeout(5000)`; concatenates tickets in
order; throws a typed `ExpoPushError` on a non-2xx status, a timeout or a
malformed body. `getPushReceipts(ids): Promise<Record<string, PushReceipt>>`
— POST `…/push/getReceipts` in chunks of 1000, same headers and timeout.
`isExpoPushToken(s)` — `^Expo(nent)?PushToken\[[^\]]+\]$`.

**Server — `server/lib/push.ts`.** `unreadInWindow(handle, userId)` — the
badge query (`count(*)` over the caller's newest 100 by `sent_at DESC, id
DESC` where `read_at IS NULL`). `messagesFor(rows, tokens, badges)` — pure:
one `PushMessage` per (row, token of that row's user): `to = token`,
`title`/`body` verbatim, `data = { id, type, pactId, friendId }`, `sound:
'default'`, `channelId: 'events'`, `badge = badges[userId]`. `deliver(rows:
NotificationRow[]): Promise<{ pushed: number }>` — returns `{ pushed: 0 }`
on an empty list; selects `push_tokens` joined to `session` for the rows'
distinct `user_id`s with `session.expires_at > now()`; computes badges per
recipient; sends; applies tickets in order — `DeviceNotRegistered` →
`DELETE push_tokens WHERE token = ?`, `ok` → `UPDATE … SET ticket_id,
ticket_at = now()`; any thrown error is caught, logged with a count
(`console.warn`), and swallowed. Never throws.

**Server — `server/routes/push.ts`** (mounted `app.route('/push', …)`
behind the session middleware). `PUT /token` → 401 anonymous; body
`{ token, platform }`; 400 unless `isExpoPushToken(token)` and `platform ∈
{ios, android}`; `INSERT … VALUES (token, me.id, session.id, platform) ON
CONFLICT (token) DO UPDATE SET user_id = excluded.user_id, session_id =
excluded.session_id, platform = excluded.platform, updated_at = now()`; 200
`{ ok: true }`. `DELETE /token` → 401 anonymous; body `{ token }`; 400 on a
malformed token; `DELETE … WHERE token = ? AND user_id = me.id`; 200
`{ ok: true }` always. No limiter.

**Server — the writers (post-commit).** `notify` (#36) returns the inserted
`NotificationRow`. Each writer's `db.transaction` returns the rows it
wrote; after it resolves the route calls `await deliver(rows)` and then
responds: `POST /friends/requests` (sent), `POST /friends/:id/accept`,
`POST /pacts` (solo and mutual), `POST /pacts/:id/accept`, `POST
/pacts/:id/cancel` (active branch), the seal route (goal completion only).
`sweepCreator` returns `{ newMisses, settled, notifications }`; `POST
/pacts/sweep` delivers its rows; `GET /api/cron/sweep` concatenates every
creator's rows and calls `deliver` once after the loop, adding `pushed` to
its summary and log line. Nothing delivers from inside a transaction;
decline, withdraw, remove, block and unblock write nothing and deliver
nothing.

**Server — `server/routes/cron.ts`.** `cron.get('/push-receipts',
bearerAuth({ token: env.cronSecret }), handler)`: `now = new Date()`; select
tokens `WHERE ticket_id IS NOT NULL AND ticket_at < now() - interval '15
minutes'`; `getPushReceipts(ids)`; per token — receipt `DeviceNotRegistered`
→ delete the row (`pruned++`); receipt `ok`, missing receipt or any other
error → `SET ticket_id = NULL, ticket_at = NULL` (`checked++`), with
`InvalidCredentials` / `MismatchSenderId` also pushed to `failed` and
`console.error`ed; a thrown client error is one `failed` entry. Respond
`{ ranAt, durationMs, schedule, checked, pruned, failed }`, 200 when `failed`
is empty, else 500; one `console.log` line. `vercel.json` gains `{ "path":
"/api/cron/push-receipts", "schedule": "0 5 * * *" }` beside #33's two.

**Server — harness (`server/test/harness.ts`).** `seedSession(u)` inserts a
real `session` row (`id`, `token`, `userId`, `expiresAt` +1 h, timestamps)
and returns it; `asUser(u, session = seededOrMocked)` mocks `getSession`
with that row so the FK holds; users cascade their sessions on cleanup.

**Client — `src/lib/notifications-native.ts`.** The lazy loader lifted from
`reminders.ts` (same header rationale): `notificationsUnsupported`
(web, Android Expo Go), `loadNotifications()` which on first call sets the
handler (`shouldShowBanner: false, shouldShowList: false, shouldPlaySound:
false, shouldSetBadge: false`) and, on Android, creates channels `events`
("Pact events", `AndroidImportance.DEFAULT`) and `reminders` ("Daily
reminder", DEFAULT); `ensureNotificationPermission()` — one
`requestPermissionsAsync()` per call, returning `{ granted, canAskAgain }`;
`setBadge(n)` → `setBadgeCountAsync(n)`, swallowed.

**Client — `src/lib/push.ts`.** `registerPush(permission)`: if unsupported
or not granted → if `useAuth.pushToken` set, `deletePushTokenApi` then clear;
else `getExpoPushTokenAsync({ projectId: Constants.expoConfig?.extra?.eas?.
projectId })` → `registerPushTokenApi(token, { token, platform })` → store
`pushToken`; every failure swallowed (`__DEV__` warn). `attachPushListeners()`
(called once from `_layout.tsx` when ready and signed in; returns a
teardown): `addNotificationReceivedListener` → `refreshNotifications()` and
`refreshFriends()` for `friend_*` or `refreshPacts()` for `pact_*`;
`addNotificationResponseReceivedListener` → `onPushTap(response)`;
`getLastNotificationResponseAsync()` → `onPushTap` once (guarded by the
response's request identifier). `onPushTap`: read `data`; `markRead(id)`;
`destinationFor(data)` → `setTab(tab)` (+ `router.dismissAll?.()` where a
modal is open) or `router.push('/pact/${pactId}')`.

**Client — `src/lib/notifications.ts`** (slice 8's pure module).
`destinationFor({ type, pactId }): { tab: 'friends' } | { tab: 'pacts' } |
{ pact: string } | null` — friend events → Friends tab; `pact_proposed` →
Pacts tab; other pact events → `{ pact }` when `pactId` is set, else
`{ tab: 'pacts' }`; `daily_reminder` → null. `src/app/inbox.tsx`'s `Row`
uses it.

**Client — `src/lib/api.ts`.** `registerPushTokenApi(token, { token,
platform })` → `PUT /push/token`; `deletePushTokenApi(token, pushToken)` →
`DELETE /push/token`.

**Client — `src/store/use-auth.ts`.** Persisted `pushToken: string | null`;
`signOut` clears it (no `DELETE`: the session cascade), calls
`cancelReminders()` and `setBadge(0)`.

**Client — `src/store/use-store.ts`.** After `refreshNotifications`,
`markRead`, `markAllRead`: `setBadge(unread of the cache)`; after a
successful `checkIn`: `syncReminders(reminderInput(get()))`.

**Client — `src/lib/reminder-plan.ts`** (pure). `planReminders({ pacts,
checkIns, meId, notificationTime, remindersEnabled, now, horizonDays = 14 })
→ { date: 'YYYY-MM-DD', title, body }[]` per the ADR: active pacts with
`creatorUserId === meId`; a frequency pact is due on a date iff in term and
(`daysOfWeek` empty or contains the weekday); a goal pact iff in term;
today counts only if `HH:MM` > now's local time and some due pact has no
check-in for today; `reminderCopy(titles)` → singular / plural title, the
existing body. `src/lib/reminders.ts`: `syncReminders(input)` → cancel every
scheduled request whose identifier starts with `mypact-reminder-`
(`getAllScheduledNotificationsAsync` + `cancelScheduledNotificationAsync`),
then schedule each plan entry with a `date` trigger at the local wall-clock
`notificationTime` on that date, `identifier: mypact-reminder-<date>`,
`channelId: 'reminders'`, no sound; `cancelReminders()`. Both no-op when
unsupported; permission is the caller's result, not requested here.

**Client — `src/app/_layout.tsx`.** The launch and foreground sequence
(slice 3's order) becomes: `refreshMe` → `syncTimezone` → graph refreshes →
`runSweep` (→ `refreshPacts` → `refreshNotifications`) → `const permission =
await ensureNotificationPermission()` → `registerPush(permission)` →
`syncReminders(reminderInput(state), permission)`. `attachPushListeners()`
mounts once when ready and signed in. Slice 3's change-password sheet calls
`registerPush(permission)` after adopting the new token (hand-off).

**Client — `src/app/settings.tsx`.** Daily reminder section: subtitle "A
nudge at {time} on days a seal is due."; when `remindersEnabled` and the last
permission result is not granted, a line "Notifications are off for My Pact
in your phone's settings." with an *Open settings* pressable
(`Linking.openSettings()`); saves re-sync as slice 3 specifies.

**Config.** `app.json`: `extra.eas.projectId` (written by `eas init`),
`plugins` gains `["expo-notifications", { "icon": "./assets/images/
notification-icon.png", "color": "<tokens.colors.ink>" }]`
(`scripts/generate-icons.mjs` emits the 96×96 white-on-transparent icon),
`android.googleServicesFile: "./google-services.json"` (committed);
`ios.bundleIdentifier` and `android.package` if slice 2 has not set them.
`.env.example`: `EXPO_ACCESS_TOKEN=` with the dashboard note and the
production-required note.

**Docs.** README "Notifications" (pushes for the nine events via the Expo
push service; tokens per session; the reminder local and honest), "Backend
status" (push live; nothing device-local remains), "Structure" (new files).
`docs/backend-setup.md`: a "Push" section with the owner checklist (Expo
account, `eas init`, Firebase project → FCM V1 service-account key uploaded
to EAS + `google-services.json`, Apple Developer → APNs key via `eas
credentials`, enhanced push security + `EXPO_ACCESS_TOKEN` on Vercel and in
`.env.local`), the dev-build loop (`expo run:ios --device` / simulator on
Xcode 14+ / `expo run:android` with Play services; Expo Go for everything
else), the receipts cron and its `curl`; delete "Not wired yet". CLAUDE.md:
the status sentence and one Architecture note (push after commit through
`deliver`; the reminder planned locally; the lazy native loader).

### Testing Decisions

A good test invokes the route with `fetch` to `exp.host` stubbed
(`vi.stubGlobal('fetch', …)` recording every call and answering with
tickets), asserts status and shape, then asserts the rows — and, for
delivery, exactly which messages were built.

- **`server/routes/push.test.ts`**: 401 anonymous ×2; 400 for
  `"not-a-token"` and `platform: "web"`; `PUT` inserts under the seeded
  session; a second `PUT` keeps one row and advances `updated_at`; the same
  token `PUT` by another user's session → one row owned by them; `DELETE`
  own → 200 and gone; `DELETE` of an unknown token and of another user's
  token → 200, rows untouched; deleting the session row (simulating
  sign-out) cascades the token.
- **`server/lib/expo-push.test.ts`**: 250 messages → three requests of
  100/100/50; 1500 ids → two receipt requests; the bearer header present iff
  `expoAccessToken` is non-empty; a 500 → `ExpoPushError`; an aborted fetch →
  `ExpoPushError`; tickets concatenated in order.
- **`server/lib/push.test.ts`**: `messagesFor` — one message per (row,
  token), payload fields exact, `badge` from the map; `deliver` — a
  recipient with two live tokens gets two messages, one whose session is
  expired gets one; a `DeviceNotRegistered` ticket removes that token; an
  `ok` ticket stores its id; exp.host throwing → resolves `{ pushed: 0 }`
  and rows stand; the badge equals `unreadInWindow` (seed 101 rows, 3 unread
  inside the window, 1 unread outside → 3).
- **Writers** (existing suites, B holding a seeded session + token): send →
  one message with the `friend_request` title; accept → one with
  `friend_accepted`; solo create → `keeper_named`; mutual create →
  `pact_proposed`; accept → `pact_accepted`; cancel active solo →
  `pact_voided`; seal reaching target → two messages (creator, keeper) and
  none on the second open day; decline / withdraw / remove / block / unblock
  → no request at all; `POST /pacts/sweep` → the creator's own rows pushed;
  `GET /cron/sweep` → `pushed` equals the messages built; a duplicate run →
  no request.
- **`server/routes/cron.test.ts`** (`push-receipts`): 401 / 401 / 400 as the
  sweep's matrix; a 20-minute-old ticket is checked and a 5-minute-old one is
  not; `DeviceNotRegistered` prunes the row; `ok` and a missing receipt clear
  the ticket; `InvalidCredentials` → 500 with the token in `failed`; counts
  match.
- **`src/lib/reminder-plan.test.ts`**: off → `[]`; no active created pacts →
  `[]`; a Mon/Wed/Fri pact plans no Tuesday; today dropped when every due
  pact has a check-in today (seal or miss); today dropped when the time has
  passed; a goal pact plans every day in term; a kept pact plans nothing; a
  cancelled/completed pact plans nothing; the term end bounds the plan; the
  horizon caps at fourteen entries; one title → "“Run” awaits its seal",
  two → "2 pacts await their seal".
- **`src/lib/notifications.test.ts`**: `destinationFor` for all nine types,
  with and without `pactId`, `daily_reminder` → null.
- **`users.test.ts`** (#25): the deleted user's `push_tokens` are gone.
- **Manual** (CLAUDE.md loop, one dev build + one Expo Go/web session, two
  accounts): as in the outcome's Q24 — background push, foreground swallow,
  tap routing and read state, badge = bell, permission revocation pruning
  the row and the Settings hint, the receipts `curl`, an uninstall pruned
  the next day, a Mon/Wed/Fri pact scheduling no Tuesday nudge, a seal
  removing today's nudge.

### Acceptance criteria

- `push_tokens` exists with the session and user cascades (`npm run
  db:migrate` applied); `PUT`/`DELETE /push/token` behave per the matrix;
  the harness seeds real sessions.
- Every writer that inserts a notification row calls `deliver` after its
  transaction and before responding; no `deliver` call sits inside a
  `db.transaction` callback (grep-clean); refusals and severances produce no
  exp.host request; the cron aggregates once and reports `pushed`.
- `deliver` never throws: an exp.host failure or timeout leaves the route's
  status and rows unchanged; a `DeviceNotRegistered` ticket deletes the
  token.
- `GET /api/cron/push-receipts` is guarded like the sweep, prunes on
  `DeviceNotRegistered`, clears other tickets, fails the run on credential
  errors, and is scheduled in `vercel.json`.
- Production refuses to boot without `EXPO_ACCESS_TOKEN`; the header is
  sent when configured.
- On a dev build: a push arrives in the background with the row's copy and
  the window badge; in the foreground nothing is shown and the bell moves;
  a tap marks the row read and lands where the inbox row does; denying
  permission then reopening removes the token and shows the Settings hint.
- The reminder schedules only days a seal is due, drops today once every
  due pact has a check-in, names the pact, and never runs on web;
  `planReminders` is pure and tested; no server code reads
  `remindersEnabled`.
- The badge equals the bell after every refresh and read mark, and is 0
  after sign-out.
- Docs updated (README, `docs/backend-setup.md`, CLAUDE.md, `.env.example`);
  `npx tsc --noEmit`, `npx expo lint`, `npm test` green.

### Out of Scope

- Raw FCM/APNs, `expo-server-sdk`, a `push_tickets` table, retries, an
  outbox, `waitUntil`.
- A server-sent reminder on any plan; a Pro cron; the reminder as a row.
- Web push (VAPID, service workers); an `eventPushEnabled` opt-out;
  provisional iOS authorization; rich content, categories or actions.
- EAS Build (dev builds stay local `expo run:*`, ADR-0018).

### Further Notes

- Accepted, not gaps: a stale reminder on a second device that was not
  opened; an offline sign-out's session and token until the next sign-in
  there or expiry; the token gap after a password change until the next
  launch or foreground; inexact Android triggers without the exact-alarm
  permission (unchanged from today).
- Use the CONTEXT.md vocabulary: Push, Push token, Reminder, Daily
  reminder, Notification, Session. A push is a knock; the row is the
  record.
- `deliver` is the only sender; `expo-push.ts` the only client; `notify`
  the only insert (ADR-0023). Keep all three that way.

### Suggested sub-issue split

1. **Server: push tokens and the Expo client** — `push_platform` +
   `push_tokens` + migration, `server/routes/push.ts` + tests,
   `server/lib/expo-push.ts` + tests, `server/lib/push.ts`
   (`unreadInWindow`, `messagesFor`, `deliver`) + tests, `server/env.ts`
   `EXPO_ACCESS_TOKEN`, `.env.example`, `package.json` `engines`, harness
   `seedSession` / `asUser`. Blocked by #36 (the `NotificationRow` type and
   `notify`).
2. **Server: post-commit delivery and the receipts cron** — `notify`
   returns its row; writers return rows and call `deliver` (friends send /
   accept; pacts create / accept / cancel; seal; `sweepCreator` return;
   sweep route; cron aggregate + `pushed`); `GET /api/cron/push-receipts`;
   `vercel.json`; `docs/backend-setup.md` "Push"; writer and cron tests.
   Blocked by 1, #37, #33.
3. **Client: push** — `src/lib/notifications-native.ts`, `src/lib/push.ts`,
   `destinationFor` in `src/lib/notifications.ts` + inbox adoption,
   `api.ts` functions, auth-store `pushToken`, `_layout.tsx` registration
   and listeners, store badge mirror, `app.json` config + generated icon,
   Settings permission hint, README / CLAUDE.md. Blocked by 1, #38, slice
   3's client sub-issue, and 5.
4. **Client: the honest reminder** — `src/lib/reminder-plan.ts` + tests,
   `reminders.ts` rewrite (`syncReminders`, `cancelReminders`, identifiers,
   channel), triggers in `_layout.tsx` / `use-store.ts` / Settings, Settings
   copy, `vitest.config.ts` include. Blocked by #21 and slice 3's client
   sub-issue; independent of 1–3 (shares `notifications-native.ts` with 3 —
   whichever lands first creates it).
5. **Owner: provisioning** (`ready-for-human`) — Expo account and `eas
   init` (project id into `app.json`); Firebase project, FCM V1
   service-account key uploaded to EAS, `google-services.json` committed;
   Apple Developer membership and the APNs key via `eas credentials`;
   enhanced push security enabled and `EXPO_ACCESS_TOKEN` set on Vercel
   and in `.env.local`; `ios.bundleIdentifier` / `android.package` if slice
   2 has not landed. Precedes 3.

---

## Outcome paragraph

**Outcome:** grilled to thirty-three decisions; three ADR drafts
(ADR-0028,
ADR-0029 — fulfilling ADR-0024's badge
consequence and ADR-0011's real-time trigger — and
ADR-0030, fulfilling ADR-0027 and superseding
ADR-0021's "reminders need Pro" in effect) record the durable ones,
CONTEXT.md gains Push and Push token and amends Reminder and Daily
reminder, and the PRD draft carries the spec in five sub-issues. The loose
plan is turned around on its own facts: the daily reminder never becomes a
push — Hobby cannot hit a minute and the phone already can — so the local
notification stays and becomes honest, planned by the device from its pact
cache for the next fourteen days: only days a seal is due, gone once today
is sealed, naming the pact; no reminder cron on any plan, no double
delivery because there is one reminder. Push carries the nine notification
events: every row is pushed once, after its transaction commits, awaited
and best-effort through one hand-rolled Expo push client (`expo-server-sdk`
is ESM-only, Node ≥ 22.12) with enhanced push security required in
production. A push token belongs to a session — `push_tokens` cascades from
`session` and `user`, so sign-out, password change, reset and deletion
revoke tokens with no client code; one `PUT` per launch and foreground
re-registers, a denied permission deletes, `DeviceNotRegistered` tickets
prune at send time and a daily receipts cron prunes the rest. An open app
swallows pushes and refreshes; a tap routes through the inbox's own rule;
the badge is the window's unread count on both sides. Web gets nothing.
Feeds slice 2: bundle ids and the APNs key live in EAS. Feeds slice 3:
`registerPush()` after the password-change token swap.

---

## Hand-offs

**Slice 8 (#36–#38) — notifications:** `notify` must return the inserted
row (`NotificationRow`); every writer's transaction should return the rows
it wrote so sub-issue 2 here can hand them to `deliver` after commit.
`destinationFor` is added to `src/lib/notifications.ts` and the inbox row
adopts it — keep the routing table in one place. The bell's derived unread
count is what the badge mirrors; keep `useUnreadCount` the single source.

**Slice 7 (#33/#34) — cron:** `sweepCreator` returns `notifications` beside
`newMisses` / `settled`; `GET /api/cron/sweep` aggregates and delivers once
after its loop and reports `pushed`; `server/routes/cron.ts` gains
`/push-receipts` in the same file with the same guard; `vercel.json` gains
a third job. Nothing else changes.

**Slice 3 — profile / settings:** the launch and foreground sequence ends
with `ensureNotificationPermission` → `registerPush` → `syncReminders`; the
change-password sheet calls `registerPush(permission)` after adopting the
new bearer token (its own session was revoked with the others); Settings'
reminder subtitle and the permission hint are this slice's copy;
`updateProfile` success on the flag or the time re-plans the reminder. No
server reads `remindersEnabled` — the flag's job is agreement across
devices.

**Slice 2 — social sign-in (deferred):** push needs `ios.bundleIdentifier`
and `android.package` (expo-application's `applicationId`); whichever slice
lands first sets them. The APNs key lives in EAS (uploaded with `eas
credentials`), not in Vercel env like the Sign in with Apple `.p8` — two
homes, two keys (or one Apple key with both services enabled, still two
homes). `google-services.json` is committed and package-bound.

**Slice 1 (#23–#25) — auth:** nothing to add to the deletion transaction —
sessions are hard-deleted and `push_tokens` cascades. The 401 seam signs
out; the token dies with the session.

**Slice 6 (#19–#21) — check-ins:** the honest reminder reads the
server-replaced `checkIns` cache: a seal or an adopted miss dated today ends
today's nudge; `checkIn`'s success path calls `syncReminders`.

**Ops:** provisioning is sub-issue 5 (`ready-for-human`); `EXPO_ACCESS_
TOKEN` must be set before the first production deploy that includes
sub-issue 1 (boot fails without it); verify with `vercel crons run
/api/cron/push-receipts` after deploy; Vercel runtime logs plus the two
cron summaries are the whole observability story.

---

## Integrated

Integrated 2026-09-14.

- ADRs: ADR-0028 (`docs/adr/0028-push-rides-the-expo-service-on-session-tokens.md`),
  ADR-0029 (`docs/adr/0029-a-push-is-a-knock-after-commit.md`), ADR-0030
  (`docs/adr/0030-the-reminder-stays-local.md`). ADR-0021 gained a one-line
  "Amended by ADR-0030" note (its "local-time reminders need Pro" clause is
  superseded in effect); ADR-0011, ADR-0024 and ADR-0027 are fulfilled, not
  amended; ADR-0016 and ADR-0023 are relied on as written (sessions cascade
  tokens; the post-commit hook lands where ADR-0023 left it).
- CONTEXT.md: `## Notifications` — **Push** and **Push token** added after
  **Reminder**; **Reminder** amended (planned by the device from its pact
  cache, never a Push). `## Account` — **Daily reminder** amended (the
  push-sender clause dropped; "each signed-in device plans it, no server
  sends it"); **Session** gained "A session's Push token dies with it."
  Every other entry unchanged.
- GitHub issues: PRD #43 (`ready-for-agent`); sub-issues #44 (server:
  `push_tokens` + migration, `PUT`/`DELETE /push/token`, `expo-push.ts`,
  `push.ts` with `unreadInWindow` / `messagesFor` / `deliver`,
  `EXPO_ACCESS_TOKEN`, harness `seedSession` — blocked by #36), #45
  (server: `notify` returns its row, post-commit `deliver` in every writer,
  `sweepCreator` / sweep route / cron aggregate with `pushed`, `GET
  /api/cron/push-receipts`, `vercel.json`, backend-setup "Push" — blocked by
  #44, #37, #33), #46 (owner provisioning, `ready-for-human`: Expo account +
  `eas init`, FCM V1 key + `google-services.json`, APNs key in EAS, enhanced
  push security + `EXPO_ACCESS_TOKEN`, bundle ids — precedes #47), #47
  (client push: `notifications-native.ts`, `push.ts`, `destinationFor`,
  auth-store `pushToken`, badge = bell, `app.json` plugin + icon, Settings
  hint, README / CLAUDE.md — blocked by #44, #38, #41, #46), #48 (client
  honest reminder: `reminder-plan.ts` + tests, `reminders.ts` rewrite,
  re-plan triggers, Settings copy — blocked by #21, #41; independent of the
  push sub-issues). README, CLAUDE.md, `schema.ts`, `app.json` and the code
  are untouched by this integration — those issues change them.
- `docs/grill-prompts.md` slice 9 marked ✅ COMPLETED 2026-09-14; the
  Usage notes now record that all ten slices are grilled (ADR-0009..0030,
  PRDs #14–#43) and that the dependency-chain note is historical.

Next free ADR number after this integration: 0031. No slices remain.
