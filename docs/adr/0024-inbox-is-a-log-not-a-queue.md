# ADR 0024: The inbox is a log of events, not a queue of tasks — rows are immutable except read state, timestamps are instants rendered relatively, the read is bounded and nothing is purged, and the daily reminder writes no row

Date: 2026-09-14
Status: accepted

## Context

Inbox rows carry display strings for time (`'Just now'`, `'Today · 09:12'`)
and the literal `'read'` for read state — shapes that cannot cross devices
or survive a refresh. The schema has instants (`sent_at`, `read_at`
timestamptz) and a `deleted_at` column with no defined meaning. Several
questions hang off that: whether rows pointing at a withdrawn proposal, a
blocked request or a deleted pact should be retracted; whether the inbox is
infinite or windowed; where the bell's number comes from; whether the
`daily_reminder` type implies a row per morning. Facts that bound the
design: Hermes ships no `Intl.RelativeTimeFormat`; Postgres cannot drop an
enum value; the pact detail screen already renders "This pact is no longer
on the books" for ids absent from the cache; ADR-0011 put the *actionable*
state in the tab badges and list sections, not in the bell.

## Decision

- **A log, not a queue.** A row records that something happened; it is
  immutable except for `read_at`. Nothing is ever retracted — not on
  withdraw, decline, block, cancel or account deletion — so a block can
  never signal through the inbox (ADR-0009) and no severance path grows a
  cleanup statement. What *awaits* the user lives where ADR-0011 put it:
  the tab badges and the Knocking / Proposed-to-you sections. A tap on a
  row whose target is gone lands on the existing not-found screen or on a
  tab where nothing awaits; no new state, no greyed rows.
  `notifications.deleted_at` stays unused and documented, like
  `check_ins.deleted_at` (ADR-0012).
- **Instants, rendered relatively.** `sentAt` and `readAt` are ISO strings
  on the wire and in the client type. A pure, hand-rolled `formatSentAt(iso,
  now)` renders "Just now", "12 min ago", "Today · 09:12", "Yesterday ·
  21:04", then the app's short date (with the year when it differs) — `Date`
  getters and the already-proven `toLocaleDateString` only. Persist v8
  discards the device-minted rows (the v4–v7 precedent); nothing migrates.
- **Read state is per user**, set server-side by `POST /notifications/:id/
  read` and `POST /notifications/read-all` (idempotent); the client flips
  optimistically and never rolls back — the next wholesale refresh is the
  truth. Answering a request or a proposal marks its row read inside the
  mutation (ADR-0011, extended to `pact_proposed`); nothing else is
  auto-read.
- **A bounded read, no purge.** `GET /notifications` returns the caller's
  newest 100 rows, no pagination; the table is never purged. Rows per user
  are bounded by the domain (at most one breach row per active pact per
  sweep, rare settlements and social events), so the window is the
  retention the user sees; a purge is one statement in the cron family if
  storage ever matters.
- **Unread is derived from the window.** The bell counts cached rows
  without `readAt` (`useUnreadCount` is unchanged) and the inbox kicker
  reads the same number; "Mark all read" is server-wide. No server-side
  count travels on the wire: "unread among what you can see" is the honest
  figure.
- **Freshness is ADR-0011's cadence**: the cache refreshes at launch after
  identity adoption, on foreground, on Home tab focus, on inbox open and
  pull-to-refresh, after the sweep trigger, and after the mutations that
  settle the caller's rows. No polling; push is the only future real-time
  trigger.
- **The daily reminder writes no row.** A reminder is a nudge to act, not an
  event about the record; a row every morning would bury real events and
  make the bell lie. `daily_reminder` remains in the enum, unused,
  documented. Slice 9 may push a reminder; nothing stores one.

## Considered options

- **Retract request rows on withdraw / block / deletion.** Rejected: four
  extra statements across other slices' routes, and a retracting block is a
  signal.
- **Grey out rows whose target is missing from the cache.** Rejected: a
  cache miss is not a fact (the cache is empty after a wipe and on a new
  device).
- **A 30- or 90-day purge now.** Rejected: hygiene for a problem the table
  does not have; the read window already hides age.
- **A server-side unread count.** Rejected: it lets the bell disagree with
  the inbox it opens.
- **Migrate display-string rows to instants.** Rejected: `'Just now'`
  carries no instant to migrate.
- **A row per daily reminder** (the enum's implication). Rejected as above.

## Consequences

- The inbox becomes a faithful account log across devices: read on the
  phone, read on the tablet.
- The bell can say "0" while unread rows older than the newest 100 exist —
  accepted, since those rows are unreachable anyway.
- Slice 9's app-icon badge (`setBadgeCountAsync`) should mirror the same
  derived number, never a server count.
