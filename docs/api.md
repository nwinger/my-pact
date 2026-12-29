# Pact API

What the iPhone and Android apps can call. Base path `/api`. JSON in and out.
Decisions behind it: [ADR-0032](adr/0032-backend-for-the-native-apps.md), for push, [ADR-0033](adr/0033-push-goes-straight-to-apple.md), and for when a pact counts as kept, [ADR-0034](adr/0034-the-limit-is-chosen-when-the-pact-is-made.md).

- **Session:** send `Authorization: Bearer <token>`. Every answer that signs someone in carries the token in the `set-auth-token` header. A session lasts 90 days from last use.
- **Origin:** native apps send `expo-origin: mypact://` on `/auth/*` calls, or no `Origin` header at all.
- **Errors:** `{ error, code? }` with a 4xx or 5xx status. `error` is a sentence in English, `code` is stable. Calls under `/auth/*` come from Better Auth and answer `{ message, code }` instead.
- **Days** are `YYYY-MM-DD` in the time zone stored on the person who made the pact. A day is open until 00:30 the next morning. Send the phone's zone with `PATCH /users/me` at launch and when the app comes forward.

## What the server can do right now

`GET /features` (no session) → `{ features: string[] }`

Always there: `check_ins`, `once`, `open_end`, `kept_limit`, `nudge`, `miss_notice`, `delete_account`, `sign_in_methods`.
Only when the keys are set on the server: `password_reset`, `apple`, `apple_web` (Apple on Android), `google`, `push` (to iPhones).

## Account

| Call | Body | Answer |
|---|---|---|
| `POST /auth/sign-up/email` | `name, email, password, timezone` | session |
| `POST /auth/sign-in/email` | `email, password` | session |
| `POST /auth/sign-out` | `{}` | |
| `POST /auth/change-password` | `currentPassword, newPassword, revokeOtherSessions: true` | new session, the other phones are signed out |
| `POST /auth/request-password-reset` | `email` | the same answer whether or not the email has an account. 503 `email_unavailable` when the server can't send email |
| `POST /auth/reset-password` | `token, newPassword` | every session is signed out, so sign in with the new password |

The email holds a web link that opens `mypact://reset-password?token=…`. It lasts one hour and works once. An account without a password gets an email that says to use Apple or Google.

### Profile

`GET /users/me` and `PATCH /users/me` → `{ id, username, email, timezone, notificationTime, tintIndex, deleted, remindersEnabled, missNotice, needsName, signInMethods }`

- PATCH takes any of `username` (3–50 characters), `timezone`, `notificationTime` (`HH:MM`), `remindersEnabled` (`false` = "No reminder"; the time is kept), `missNotice` (`"now"` or `"reminder"`).
- `needsName` is true when Apple or Google gave no usable name. Ask for one and PATCH `username`.
- `tintIndex` is 0–3, set once per person: one friend, one colour on every phone.
- Other people come as `{ id, username, email, timezone, notificationTime, tintIndex, deleted }`. When `deleted` is true the person left: `username` is `"deleted"` and `email` is empty.

### Apple and Google

A **proof** says who the person is. The same proof is used to sign in, to add a way in and to delete the account:

- iPhone, Apple: `{ provider: "apple", idToken, nonce, authorizationCode, name?: { firstName, lastName } }`. `nonce` is the raw value; give Apple its SHA-256 in hex. `name` only comes the first time, so send it at once.
- Both, Google: `{ provider: "google", idToken, nonce? }`. The token must be made for one of the server's Google client IDs.
- Android, Apple: `{ provider: "apple", grant, verifier }`, see below.

| Call | Body | Answer |
|---|---|---|
| `POST /social/sign-in` | proof | `{ user }` and a session. Makes the account the first time |
| `GET /sign-in-methods` | | `{ methods: [{ method, email? }] }`, method is `password`, `apple` or `google` |
| `POST /sign-in-methods/social` | proof | adds it, `{ methods }` |
| `POST /sign-in-methods/password` | `newPassword` | adds a password to an account without one |
| `DELETE /sign-in-methods/:method` | | `{ methods }`. 409 `last_method` for the only one |

Codes: `account_exists` (409, with `email`: that email has an account with a password. Sign in with the password, then `POST /sign-in-methods/social` with the same proof), `invalid_token` (401), `provider_unavailable` (503, no keys on the server), `provider_failed` (502, Apple didn't answer or the code is older than five minutes: ask Apple again), `already_used` (409, that Apple or Google account belongs to someone else), `already_added` (409).

**Apple on Android.** Make a random `verifier` (43–128 characters). Open `GET /social/apple/start?challenge=<base64url SHA-256 of verifier>` in a Custom Tab. It comes back as `mypact://apple?grant=…`, or `mypact://apple?error=cancelled` / `error=failed`. The grant lasts five minutes and works once, except after `account_exists`, where it can be used once more.

### Delete account

`POST /users/me/delete` with `{ password }`, or with a proof when the account has no password. The proof must be made for this (at most ten minutes old). Five tries an hour, then 429 with `Retry-After`.

Codes: `wrong_password` (400), `invalid_token` (401), `wrong_account` (400, another Apple or Google account), `proof_required` (400).

The person's own pacts, check-ins and friendships are erased, and Apple is told to forget the app. Pacts a friend made and the person held end (`cancelled`) and stay in the friend's list with `deleted` on the other person. Every friend gets `friend_left` in the inbox.

## Friends

`GET /friends`, `POST /friends/requests { email }` → `{ result: "sent" | "not_found" | "duplicate" | "self" }`, `POST /friends/:id/accept | decline | block`, `DELETE /friends/:id`.

## Pacts

`GET /pacts` → `{ pacts, counterparts, checkIns }`: everything the person made or holds someone to. Days that have closed are recorded before the answer is made, so there is no separate call for that.

```
pact      { id, creatorUserId, keeperUserId, title, description,
            type: "frequency" | "goal" | "once",
            status: "active" | "pending" | "completed" | "incomplete" | "cancelled",
            startDate, endDate: string | null, daysOfWeek: number[] | null,
            goalTarget: number | null, goalUnit,
            missesAllowed: number | null, goalEnough: number | null,
            isMutual, mutualPactId, tintIndex,
            endedAt: ISO | null, nudgedToday: boolean }
checkIn   { id, pactId, userId, date, status: "completed" | "failed", progressValue: number | null }
```

A finished pact is `completed` when it was kept and `incomplete` when it wasn't. The limit is on the pact, whether someone chose it or not:

- `missesAllowed`, on `frequency` with an end: how many due days may be missed. 6 of 30 days means it is kept at 24.
- `goalEnough`, on `goal`: kept from this amount on. The pact runs on to `goalTarget` or its last day. It can be `completed` with less than the target, so show the sum of the check-ins and not the target.
- Both are `null` for `once` and for `frequency` with no end.

`POST /pacts` → 201 `{ pact }`

- `title` (1–100), `keeperUserId` (a friend), `isMutual?`, `description?`, `tintIndex?`
- `type: "frequency"` with `daysOfWeek` (0 = Sunday … 6 = Saturday, all seven = every day), `"goal"` with `goalTarget` (above 0, decimals are fine) and `goalUnit`, or `"once"`.
- `missesAllowed?` (a whole number, 0 or more; one above what the days allow is lowered) and `goalEnough?` (above 0, at most `goalTarget`). Left out or `null`: one day in five, rounded down, and all of the goal. Ignored where the pact has no such limit.
- One of `endDate: "YYYY-MM-DD"` (the last day, included), `endDate: null` (no end; not for `once`) or `durationDays`.
- "Before Friday" is `endDate` = Thursday.
- `isMutual: true` makes a proposal (`pending`). It starts the day the friend says yes, and a chosen `endDate` stays put. In "until we're both there" each person has their own pact with the same `mutualPactId`, and each finishes on reaching the target.

`POST /pacts/:id/accept` (409 `expired` when the last day has passed), `/decline`, `/cancel` (the person who made it: ends it, or takes back a proposal).

Ending a shared pact ends the friend's too. The exception is a `goal` that has reached `goalEnough`: it becomes `completed` instead of `cancelled`, and the friend's goes on.

`POST /pacts/:id/check-ins` `{ date, status?, progressValue?, checkedAt? }` → 201 `{ checkIn, pact, created: true }`, or 200 with `created: false` when the day already had an answer. The first answer stands.

- `status: "failed"` is "I didn't make it". The friend hears of it at once. On `frequency` it is a missed day (`pact_breach`). On `once` it is taken on the last day only (`endDate`), and it ends the pact as `incomplete` (`pact_finished`). Before that the answer is 409 `not_a_due_day`. A `goal` can't miss a day (400).
- `progressValue` (above 0) is required for `goal`, and not allowed otherwise. One a day.
- `checkedAt` (ISO) is when the person tapped. Send it when a saved check-in goes out late: it is accepted for seven days if the day was open at that moment, also when the server had already marked the day as missed. The friend is told.
- Codes, all 409: `day_closed`, `day_not_started`, `outside_pact`, `not_a_due_day`, `not_active`. None of them get better by trying again.

`POST /pacts/:id/nudge` → `{ ok }`. For the person who holds it, one per day. 409 `already_nudged`, `nothing_open` or `not_active`.

## Inbox

`GET /notifications` → `{ notifications: [{ id, type, title, body, data, sentAt, readAt, pactId, friendId }] }`, the newest 100. `POST /notifications/:id/read`, `POST /notifications/read-all`.

`title` and `body` are ready to show. `data` has the parts, if the app wants to write its own sentence:

| type | to | data |
|---|---|---|
| `friend_request` | the one asked | `name` |
| `friend_accepted` | the one who asked | `name` |
| `keeper_named` | the one who holds it | `name, title, endDate` |
| `pact_proposed` | the friend | `name, title, endDate` |
| `pact_accepted` | the one who proposed | `name, title` |
| `pact_voided` | the one who holds it | `name, title, yoursEnded` |
| `pact_breach` | the one who holds it | `name, title, dates, inARow` |
| `miss_corrected` | the one who holds it | `name, title, date` |
| `progress_added` | the one who holds it | `name, title, date, amount, total, target, unit` |
| `pact_finished` | both, or only the one who holds it when a check-in finished it | `name, title, pactType, reached, kept?, days?, total?, target?, enough?, unit?`. `reached` is true when the pact was kept |
| `nudge` | the one who made the pact | `name, title` |
| `friend_left` | every friend | `name, titles` |

`missNotice: "reminder"` holds back `pact_breach` until the person's `notificationTime` the day after the missed day. The push waits with it.

## Push

Every row in the inbox is also pushed to the phones the person is signed in on.

`PUT /push/device` `{ platform: "ios", token, environment? }` → `{ ok }`

- `token` is the device token in hex. `environment` is `"production"` (when left out) or `"sandbox"`, for an app run from Xcode.
- Send it after signing in and whenever iOS gives a new one. It is safe to repeat. There is one per session, and it goes with the session: after signing out there is nothing to remove, and after a new password it must be sent again.
- 503 `push_unavailable` when the server has no keys. `push` in `/features` says so beforehand.

What the phone gets:

```
{ aps: { alert: { title, body }, badge, "thread-id", "interruption-level", sound? },
  id, type, pactId, friendId }
```

- `id` is the row in the inbox. `title` and `body` are the row's own; a very long `body` is cut. A tap goes where the row would go.
- `badge` is the number of unread rows among the newest 100.
- News of something that was done comes at once. News of a day that closed comes within about half an hour, and what `missNotice: "reminder"` held back within a quarter of an hour of the person's reminder time.
- From 22 to 7 where the person is, it comes with no sound and no banner (`passive`). Not so for a `nudge`, or for a `pact_breach` with `missNotice: "reminder"`.

## Cron

`GET /cron/sweep` with `Authorization: Bearer <CRON_SECRET>` closes days for everyone. It also pushes what is due and what failed before. Vercel calls it every 15 minutes.
