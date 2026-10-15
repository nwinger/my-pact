# ADR 0027: The reminder opt-out lives on the account and governs only the daily reminder

Date: 2026-09-14
Status: accepted
Deferred by ADR-0031: accepted, not scheduled — ships with slice 3 (#39) when a real user hits one of its gaps, or bundled with slice 1.

## Context

`remindersEnabled` is a device-local zustand slice (default on) that decides
whether `src/lib/reminders.ts` schedules the one daily local notification at
the user's `notificationTime`. The server stores *when* to remind
(`notificationTime`, `timezone`) but not *whether*, so the push sender slice
9 will build — and any second device — cannot see an opt-out. Slice 7 settled
that per-user local-time reminders are not schedulable on Vercel Hobby and
left slice 9 to choose between keeping the local notification and a Pro cron;
either way the sender needs the flag. Slice 9's prompt also asks whether "off"
should silence breach and friend pushes too — a product question this slice
must answer before the flag exists.

## Decision

- `remindersEnabled` becomes a Better Auth additional field on `user`
  (`boolean`, default `true`, `input: false`), written through `PATCH
  /users/me`, carried by `profile()` and adopted into the client's `me` row
  like every other preference. The persisted store slice and
  `setRemindersEnabled` are removed; no persist-version bump.
- **Scope: the daily reminder only.** The flag means exactly "send me the
  daily reminder at `notificationTime` in `timezone`". It never silences
  accountability events — a miss, a settlement, a goal completion, a friend
  request, a proposal — which are the contract speaking, not reminders; the
  operating system's notification permission is the blanket switch for
  anyone who wants silence. If slice 9 wants an opt-out for accountability
  pushes it gets its own field with its own name.
- The flag is intent, per account. Delivery capability — permission granted,
  a push token — is per device and not this flag's concern.
- Until push lands, every signed-in device schedules its local reminder from
  the account flag after each successful profile adopt. Account deletion's
  anonymization sets the flag false; any sender skips tombstones regardless.

## Considered options

- **A per-device flag beside the push token.** Rejected: the daily reminder
  is one nudge per person; a device toggle would let two phones disagree
  about one intent.
- **One flag for every push.** Rejected: it lets a user keep a witness while
  never hearing from the contract — the product's premise inverted.
- **Two toggles now.** Rejected: a switch for pushes that do not exist yet.

## Consequences

- Slice 9 sends the daily reminder to users with `remindersEnabled` and a
  live token, and never consults the flag for event pushes; double delivery
  during the local-to-remote transition is slice 9's to settle.
- Existing accounts revert to reminders-on (a device-local "off" cannot be
  migrated without a write; the two accounts are the owner's).
