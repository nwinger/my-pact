# ADR 0029: A push is a knock, not a record — every notification row is pushed once after its transaction commits, awaited and best-effort; the app shows nothing in the foreground; one routing rule serves inbox and push; the badge is the inbox window's unread count on both sides; the reminder is never a push

Date: 2026-09-14
Status: accepted
Deferred by ADR-0031: accepted, not scheduled — ships with slice 9 (#43) once slice 8 is live and Keepers ask to hear of misses without opening the app.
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
