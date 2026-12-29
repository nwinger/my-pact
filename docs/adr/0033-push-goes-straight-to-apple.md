# ADR 0033: Push goes straight to Apple — a notification row is its own outbox, a phone belongs to a session, and the cron runs every 15 minutes

Date: 2026-12-29
Status: accepted
Replaces ADR-0028 (Expo's push service). Changes parts of ADR-0021, 0029 and 0032. Each point below names the one it changes.

## Context

A friend hears of a missed day only when they open the app. That is the news
the app is about. ADR-0028 and 0029 planned push for the Expo app and were
deferred. The apps are native now (ADR-0032), so nothing makes an Expo token any
more, and the owner has asked for push, iPhone first.

A miss is not written by a tap. It is written when the day closes at 00:30, by
the cron or by whoever looks next. Two cron runs a day could bring the news half
a day late, and a notice held back until the friend's own reminder time
(`missNotice: "reminder"`) had nothing to send it at that time.

## Decision

1. **Straight to Apple** (replaces 0028). `server/lib/apns.ts` speaks HTTP/2 to
   APNs with a token signed by our own key: one connection per batch, five
   seconds for all of it. Android gets its own sender beside it. `platform` has
   `android` from the start, so that is code and not a migration.
2. **A row is its own outbox** (changes 0029, "no outbox"). `pushed_at` on
   `notifications` is empty until a run takes the row, in the same statement
   that finds it, so two runs never send the same one. If no phone got it and
   Apple may take it later, the field is emptied again and the next cron run
   tries. The row's id is the collapse id, so a repeat replaces and doesn't add.
3. **Requests send their own news, the cron sends the rest.** After a POST on
   friends, pacts or deletion, and after a sweep that wrote something, rows from
   the last minute go out before the answer. The cron takes the last 24 hours:
   what was held back, and what failed. Older news stays in the inbox only.
4. **The cron runs every 15 minutes** (changes 0021 and 0032, twice a day), with
   `schedules` in `vercel.json`. The free plan allows that for `schedules`; the
   older `crons` may run only once a day there. It is about 3,000 runs a month,
   and the free plan skips runs past 5,000 instead of billing them. News of a
   miss comes at most about half an hour after the day has closed. `crons` had
   to go in the same change, or the route would run twice.
5. **A phone belongs to a session** (as 0028). `push_devices` has one row per
   session and goes with it: signing out, a new password and deletion need no
   code. A phone that signs in as someone else moves along. `410`,
   and `400 BadDeviceToken`, delete the row. Every other refusal is our own
   setup: it is logged, and the phone is kept.
6. **Quiet at night.** From 22 to 7 where the friend is, a push goes into the
   list on the lock screen with no sound and no banner (Apple's `passive`),
   because days close at midnight. A nudge comes as usual: it is about today, and
   Apple drops it when the day is over. So does a miss that the friend asked to
   hear at their own reminder time.
7. **No keys, no push**, and `GET /features` says so (0032, point 15).
   In development the push is printed, like mail.

The rest of 0029 holds: every row is pushed, the text is the row's own, the badge
is what is unread among the newest 100, an open app shows nothing and refreshes,
and the reminder is never a push. Of 0028, "a push token belongs to a session"
and "no web push" hold.

## Considered options

- **Firebase for both platforms.** One sender, but another party between us and
  Apple, and its SDK in an iPhone app that has no packages.
- **A queue.** The row already is one. The cost: if the server dies between
  taking a row and sending it, that push is lost. The row is still in the inbox.
- **`pg_cron` in the database.** Runs every minute, but needs an extension, a
  stored secret and one more place to look. Worth it if 15 minutes is too slow.
- **Quiet hours the person can set.** The design has no such setting, and the
  phone has its own Focus.

## Consequences

- Migration `0004` goes before the code: every write looks for `pushed_at`.
- `schedules` is in beta at Vercel. If it goes away, `crons` once a day still
  works on the free plan, with later news.
- Whoever did something waits for Apple too, normally well under a second and
  never more than five.
- The Expo app gets no push. Its issue (#43) is answered by this for iPhone;
  Android is still open.
