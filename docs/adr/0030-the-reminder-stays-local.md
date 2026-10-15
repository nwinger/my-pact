# ADR 0030: The daily reminder stays a local notification, planned honestly by the device — only on days a seal is due, gone once the day is sealed, pact-aware — and is never a push, a row or a cron

Date: 2026-09-14
Status: accepted
Deferred by ADR-0031: accepted, not scheduled — ships with slice 9 (#43) once slice 8 is live and Keepers ask to hear of misses without opening the app.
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
