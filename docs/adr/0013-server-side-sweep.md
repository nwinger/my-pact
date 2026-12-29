# ADR 0013: Accountability rules move server-side with the ledger — the Sweep is server code, device-triggered until the cron

Date: 2026-09-14
Status: accepted
Changed by ADR-0032: reading pacts or the inbox runs the Sweep, so there is no `POST /pacts/sweep`.
Changed by ADR-0034: the limit is chosen when the pact is made, and 80 % is only what holds when nobody chose.
Extended by ADR-0021: the Sweep now runs on a Vercel cron for every Creator with an active pact; the device trigger stays as the creator's fast path.

## Context

`src/lib/engine.ts` is the interim scheduler: on launch and foreground it
records `failed` check-ins for missed required days, mints breach notices,
and reports goal completions and end-of-term settlements to the interim
`/complete` and `/settle` endpoints, the latter with a client-supplied
verdict the server could not check. Once check-ins are a server-replaced
read cache (the friends/pacts sync idiom, ADR-0008), locally recorded
misses cannot survive a refresh: breach notices would re-fire daily, the
profile's success rate would read 100 %, and the ledger would show no miss
to anyone. ADR-0004 already names the end-state — "the scheduler rules live
exactly once, server-side, and the cron's test suite is the executable
spec" — and the data those rules read is server-side after this slice.

## Decision

- The miss and settlement rules become pure functions in
  `server/lib/ledger.ts` — `closedRequiredDays`, `settlementVerdict`
  (`sealed / required ≥ 0.8`), `goalReached` — over `sealableDates` from
  `server/lib/dates.ts`, with the tests ported from `engine.test.ts`.
- **`POST /pacts/sweep`** runs them for the caller's *active created*
  pacts in one transaction: batch-insert `failed` rows for every closed
  required day without a row (conflict-tolerant), settle frequency pacts
  whose end date is closed, complete goal pacts at target, and mark goal
  pacts whose end date is closed and target unmet `incomplete` (the case
  the engine had no endpoint for). It returns `{ newMisses, settled }` and
  is safe to run any number of times. `/complete` and `/settle` are
  removed.
- **The creator's device triggers it** on launch and foreground (the
  existing per-day stamp), then refreshes, then mints the creator's local
  notices from the results exactly as today. The trigger stays
  creator-scoped in the interim: a keeper-triggered sweep would author the
  creator's misses first and silence the creator's own breach notice until
  notifications are server-written. Keeper nudges stay dark until the
  notifications slice; keeper *visibility* of misses arrives now.
- `engine.ts` shrinks to notice minting; `runReconcile` becomes `runSweep`.
- Escalation ("≥ 3 trailing misses") is computed from the ledger each time;
  there is no counter column.

## Considered options

- **Client keeps computing misses and POSTs `failed` rows.** Rejected: a
  batch endpoint plus a server validator for client-authored misses plus the
  rule on the client for one more slice — more code, same trust bound as the
  `/settle` verdict this ADR retires.
- **Derive misses from absence and record no `failed` rows until the
  cron.** Rejected: the ledger loses "missed", notification dedupe loses its
  basis, and the cron slice would introduce failed rows and their catch-up
  from scratch.
- **Keeper-triggered sweeps now.** Deferred to the cron for the notice
  reason above.

## Consequences

- Slice 7 is a trigger change: a `CRON_SECRET`-guarded route that runs the
  same per-user function for every user with active pacts, on whatever
  cadence the plan allows (daily ±59 min on Hobby, hourly or finer on Pro).
  Because the sweep is idempotent and reconciliation-based, Vercel's
  documented best-effort delivery (duplicate or missed invocations, no
  retries, possible overlap) needs no locks.
- Whether the client trigger survives the cron is slice 7's call; it is
  safe either way. On Hobby it would remain the fast path.
- The keeper's ledger for a kept pact lags until the creator's device
  sweeps — the same honest lag the app already lives with, ended by the
  cron.
