# Pact API

What the iPhone and Android apps can call. Base path `/api`. JSON in and out.
Decisions behind it: [ADR-0032](adr/0032-backend-for-the-native-apps.md).

- **Session:** send `Authorization: Bearer <token>`. Every answer that signs someone in carries the token in the `set-auth-token` header. A session lasts 90 days from last use.
- **Origin:** native apps send `expo-origin: mypact://` on `/auth/*` calls, or no `Origin` header at all.
- **Errors:** `{ error, code? }` with a 4xx or 5xx status. `error` is a sentence in English, `code` is stable. Calls under `/auth/*` come from Better Auth and answer `{ message, code }` instead.
- **Days** are `YYYY-MM-DD` in the time zone stored on the person who made the pact. A day is open until 00:30 the next morning. Send the phone's zone with `PATCH /users/me` at launch and when the app comes forward.

## What the server can do right now

`GET /features` (no session) → `{ features: string[] }`

Always there: `check_ins`, `once`, `open_end`, `nudge`, `miss_notice`, `delete_account`, `sign_in_methods`.
Only when the keys are set on the server: `password_reset`, `apple`, `apple_web` (Apple on Android), `google`.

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
            goalTarget: number | null, goalUnit, isMutual, mutualPactId, tintIndex,
            endedAt: ISO | null, nudgedToday: boolean }
checkIn   { id, pactId, userId, date, status: "completed" | "failed", progressValue: number | null }
```

A finished pact is `completed` or `incomplete`. For `frequency` the line is 80 % of the days. The drawing shows no pass or fail, so treat both as finished and count the days.

`POST /pacts` → 201 `{ pact }`

- `title` (1–100), `keeperUserId` (a friend), `isMutual?`, `description?`, `tintIndex?`
- `type: "frequency"` with `daysOfWeek` (0 = Sunday … 6 = Saturday, all seven = every day), `"goal"` with `goalTarget` (above 0, decimals are fine) and `goalUnit`, or `"once"`.
- One of `endDate: "YYYY-MM-DD"` (the last day, included), `endDate: null` (no end; not for `once`) or `durationDays`.
- "Before Friday" is `endDate` = Thursday.
- `isMutual: true` makes a proposal (`pending`). It starts the day the friend says yes, and a chosen `endDate` stays put. In "until we're both there" each person has their own pact with the same `mutualPactId`, and each finishes on reaching the target.

`POST /pacts/:id/accept` (409 `expired` when the last day has passed), `/decline`, `/cancel` (the person who made it: ends it, or takes back a proposal).

`POST /pacts/:id/check-ins` `{ date, status?, progressValue?, checkedAt? }` → 201 `{ checkIn, pact, created: true }`, or 200 with `created: false` when the day already had an answer. The first answer stands.

- `status: "failed"` is "I didn't make it": `frequency` only. The friend hears of it at once.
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
| `pact_finished` | both, or only the one who holds it when a check-in finished it | `name, title, pactType, reached, kept?, days?, total?, target?, unit?` |
| `nudge` | the one who made the pact | `name, title` |
| `friend_left` | every friend | `name, titles` |

`missNotice: "reminder"` holds back `pact_breach` until the person's `notificationTime` the day after the missed day. There is no push yet, so the app sees new rows when it asks.

## Cron

`GET /cron/sweep` with `Authorization: Bearer <CRON_SECRET>` closes days for everyone. Vercel calls it twice a day, for people whose friends don't open the app.
