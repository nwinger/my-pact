# ADR 0012: The ledger is server-authoritative — open days seal, closed days miss, and a conflict-tolerant insert settles every race

Date: 2026-09-14
Status: accepted
Changed by ADR-0032: a person can report a miss themselves, and a check-in saved offline can replace a miss the Sweep wrote.
Extended by ADR-0026: the timezone is now PATCHed on launch and foreground and adopted only once the server confirms; profile writes are server-confirmed.

## Context

Check-ins are the daily core action and the only domain slice still enforced
entirely on the device: `checkIn` in `src/store/use-store.ts` applies every
rule (today + grace only, one per day, creator-only, active-only) and writes
AsyncStorage; the rows die on sign-out and never reach the Keeper, whose
detail view is terms-only. The schema was ready from ADR-0001 — immutable
rows, unique per (pact, user, date), an IANA timezone per row — but no route
writes it. Three things were undecided or contradictory: the README allowed
backfill "up to 7 days" while the store never did (`canBackfill` was dead
code); the prompt's plan validated a client-supplied date against a
client-supplied timezone; and the accountability cron (slice 7) needs a
deadline it can share with the seal path. That last point is shaped by a
platform fact: Vercel Hobby cron runs at most once a day with per-hour
precision, so "sweep at each user's 00:30" is not a schedulable moment —
the deadline has to be a *rule* evaluated whenever the sweep happens to run.

## Decision

- **Clock of record.** The server clock and the user's stored IANA timezone
  (device-owned, PATCHed on every launch). A seal request carries only the
  `date` being sealed and, for goal pacts, a `progressValue`; the row's
  `timezone` is filled server-side. There is no anti-cheat: the only person
  a user can deceive is themselves and a friend who volunteered to witness,
  and the one lever left (changing the phone's zone) is recorded on the row.
- **Open and closed days.** `sealableDates(now, timezone)` — today in the
  zone, plus yesterday while local time is before 00:30 — is the single
  definition of "open"; a day is closed afterwards. Open days can be sealed
  and closed days can be missed, never the reverse. The client keeps its
  own grace helper for rendering; the server is the judge.
- **No backfill, no un-seal, no edits.** One immutable row per (pact, user,
  date) for both shapes — a second goal log the same day is refused. The
  README's 7-day rule is withdrawn and `canBackfill` deleted. `deleted_at`
  on `check_ins` stays unused: the unique index is non-partial, so a
  tombstone would block re-sealing anyway; a future un-seal needs its own
  ADR and a partial index.
- **Every ledger write is a conflict-tolerant insert**:
  `INSERT … ON CONFLICT (pact_id, user_id, date) DO NOTHING RETURNING`. A
  zero-row result means "already on the record": the seal route returns
  the existing row with `created: false` — whatever its status — and the
  client adopts it; the sweep simply moves on. First writer wins. This one
  idiom is the whole concurrency story: double taps, retries after a
  dropped response, two devices, and the seal-versus-sweep race at 00:30
  (both sides evaluate the same rule on the same clock, so the loser is
  inside a sub-second window and the record honestly shows the miss).
- **Goal completion happens in the seal transaction**: sum of completed
  progress ≥ target flips the pact `completed` with a conditional update.
  The interim `POST /pacts/:id/complete` is removed.
- **Keeper transparency**: `GET /pacts` carries the ledger for every listed
  pact, both roles, `progressValue` included — naming a keeper is the
  consent to be seen (CONTEXT.md).
- **Online-only, optimistic sealing**: a local row, an immediate POST, then
  either the server row or a rollback with an explicit error. No persisted
  outbox — a queued seal flushed after 00:30 would be rejected by the rule
  above, and a seal that vanishes hours later is worse than a failed tap.
- **Migration**: persist v7 discards device-local check-ins (the v4/v5/v6
  precedent); nothing unverifiable is uploaded.

## Considered options

- **Trusted client timestamps / an outbox that flushes late.** Rejected:
  unverifiable, and the same spoof surface the threat model declines to
  guard — only now load-bearing.
- **`ON CONFLICT DO UPDATE` to let a validated-in-time seal overwrite the
  sweep's `failed` row.** Rejected: it would have to retract a breach notice
  minted in the same sweep, for a millisecond window.
- **Seven-day backfill.** Rejected: a seal pressed on Thursday for Monday
  witnesses nothing, and it would flip immutable rows.
- **A separate `GET /pacts/:id/check-ins`.** Rejected for now: the detail
  screen reads the cache by decision, and one snapshot keeps shelf and
  ledger consistent. Revisit if the payload is ever measured as a problem.

## Consequences

- Slice 7 inherits `sealableDates` as the deadline and the insert idiom as
  its idempotency: a cron run that is late, duplicated or overlapping
  changes nothing it has already recorded. Failed rows are final.
- The keeper's streak and week strip are computed with the keeper's device
  day against the creator's date keys — a display off-by-one near midnight
  across zones, accepted.
- A device whose zone changed before the launch PATCH landed may get a 409
  on a seal; the client rolls back and the next launch re-syncs.
