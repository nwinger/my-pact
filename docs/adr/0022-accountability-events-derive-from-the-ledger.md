# ADR 0022: Accountability notices derive from the ledger, never from who triggered the Sweep — the client's interim notices come from the refresh delta, and `engine.ts` retires as `notices.ts`

Date: 2026-09-14
Status: accepted

## Context

Slice 6 mints the creator's local breach and settlement notices from the
`POST /pacts/sweep` response (`newMisses`, `settled`) and kept the trigger
creator-scoped precisely because any other author would answer the
creator's own call with nothing (ADR-0013, considered options). The cron
(ADR-0021) is that other author, and it authors
first in exactly the case it exists for: the user who stayed away comes
back and would receive no "misses in a row" notice at all. Notification
rows remain device-local until the notifications slice; the schema's
`notifications` table has no writer.

Two facts shape the fix: the persisted zustand cache is the previous
snapshot of the ledger, so "what changed since I last looked" needs no
watermark column; and `src/lib/streaks.ts` already derives the visible miss
from absence — a `failed` row's job is the ledger screen, the success rate,
the notice and settlement.

## Decision

- **Principle.** Accountability events are derived from *changes to the
  record*, by whoever observes the change — never from the trigger that
  caused it. Server-side (notifications slice), the writer of a change
  writes its event in the same transaction: the Sweep for misses and
  settlements, the seal for goal completion. Client-side, until then,
  notices derive from the ledger delta of each wholesale refresh.
- **`ledgerDelta(previous, next, meId)`** — pure, in `src/lib/notices.ts`:
  `newMisses` are `failed` rows in `next` for pacts I created whose
  `(pactId, date)` is absent from `previous`; `settled` are pacts I created
  whose status went `active → completed | incomplete` (`cancelled` mints
  nothing — void events belong to the notifications taxonomy). An empty
  previous ledger (first sync after a wipe, sign-in or new device) yields
  nothing. `refreshPacts` runs it after a successful list read and mints
  through `noticesFor`; every wholesale replacement mints exactly once,
  because a cached row is never new again. The sweep response is no longer
  read by the client; a trigger only makes the ledger current.
- A `failed` row adopted through the seal response (`created: false`)
  enters the cache outside a refresh and mints nothing — the user watched
  the day close.
- Each device mints for what it has not seen: the device-local inbox is
  honest per device until server rows replace it.
- **`src/lib/engine.ts` → `src/lib/notices.ts`** (`noticesFor`,
  `ledgerDelta`), `engine.test.ts` → `notices.test.ts`, `vitest.config.ts`
  updated; the word "engine" leaves the codebase, as CONTEXT.md's Sweep
  entry asks. The executable spec of the accountability rules is
  `server/lib/ledger.test.ts`; the cron route tests prove the same function
  sweeps everyone. `notices.ts` is deleted when server rows land.

## Considered options

- **Honest silence until server rows exist.** Rejected: it regresses the
  one accountability moment the cron exists for, and a notice minted from
  a real server row is not fabricated data — it is the ledger speaking.
- **Pull the server-written rows forward into this slice.** Rejected: the
  row shape and taxonomy are the notifications slice's design (ADR-0011
  declined the same pre-writing for friend events).
- **Keep minting from the sweep response and make the cron skip users who
  will open the app.** Rejected: unknowable.
- **A persisted per-pact watermark.** Rejected: the cache is the watermark.

## Consequences

- The notifications slice inherits the exact event list (miss, settlement,
  goal completion) and the in-transaction rule; `ledgerDelta` and
  `noticesFor` are deleted with it.
- Escalation copy stays computed from the ledger at minting time
  (ADR-0013); no counter column.
- Until server rows exist, a user with two devices sees one notice per
  miss per device.
