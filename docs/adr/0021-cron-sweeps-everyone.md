# ADR 0021: The Sweep runs on a Vercel cron for every Creator — the device trigger stays as the fast path; idempotent by construction, no locks, no chunking

Date: 2026-09-14
Status: accepted
Changed by ADR-0032: pacts are swept under a row lock, and a missing `CRON_SECRET` closes the route instead of stopping the server.
Changed by ADR-0033: one schedule every 15 minutes instead of two daily jobs, and it sends the pushes too.
Amended by ADR-0030: the "local-time reminders need Pro" clause is superseded in effect — the daily reminder stays a local notification planned by the device; no reminder is scheduled server-side on any plan.
Extends ADR-0013 (the Sweep was device-triggered "until the cron").

## Context

ADR-0013 moved the miss and settlement rules server-side as
`POST /pacts/sweep`, triggered by the creator's device on launch and
foreground. That leaves a hole the rules cannot close on their own: a
creator who does not open the app accrues no recorded misses, an abandoned
pact never settles, and the keeper's ledger lags until the creator returns.
ADR-0001 planned "Vercel cron jobs hitting Hono routes" for exactly this.

Platform facts (Vercel docs, 2026-07/08): 100 cron jobs per project on
every plan. Hobby runs each job at most once per day, fired anywhere inside
the scheduled UTC hour, and refuses more frequent expressions at deploy;
Pro is per-minute. A cron is an HTTP GET to the production deployment only,
carrying `Authorization: Bearer <CRON_SECRET>` when that env var exists,
user agent `vercel-cron/1.0` and an `x-vercel-cron-schedule` header.
Delivery is best effort: a run can be lost, invoked twice, or overlap the
next if it outlives the interval; nothing is retried. Vercel's own guidance
is idempotent, reconciliation-based jobs. With Fluid compute a Hobby
function may run 300 s.

Hono 4.12 ships a timing-safe `bearerAuth` middleware, and handlers run in
registration order, so a route registered before the session middleware is
not wrapped by it.

## Decision

- **Route.** `GET /api/cron/sweep` in `server/routes/cron.ts`, mounted
  before `app.use('*', session)` so the cron secret never reaches Better
  Auth's bearer plugin. Guarded by `bearerAuth({ token: env.cronSecret })`
  — 401 missing or wrong, 400 malformed. `CRON_SECRET` is required in
  production (boot fails without it) with a dev fallback, like
  `BETTER_AUTH_SECRET`; generate it with `openssl rand -hex 32`. No
  user-agent check; the schedule header is logged, never branched on. A
  user session is not cron auth.
- **Work.** Select every Creator with at least one active, non-deleted
  pact (distinct creator + stored timezone, ordered by id). For each, run
  `sweepCreator(creatorId, timezone, now)` — the very function
  `POST /pacts/sweep` runs for its caller, lifted into `server/lib/sweep.ts`
  — in its own transaction. A creator whose sweep throws is caught, logged
  and counted; the loop continues. One `now` per run.
- **Cadence.** Two daily jobs in `vercel.json` on Hobby: `0 1 * * *` and
  `0 9 * * *` UTC, both at `/api/cron/sweep`. Closedness is evaluated at
  run time in each creator's zone, so the hour never has to match anyone's
  00:30 — it only bounds how late a closed day is recorded for people who
  do not open the app (Europe ≤ ~3.5 h, the Americas ≤ ~4.5 h, Asia-Pacific
  ≤ ~13.5 h, jitter included). Levers, config-only: a third daily job at
  `0 17 * * *`; on Pro, `*/30 * * * *`. Nothing is scheduled per user.
- **The device trigger stays** as the creator's fast path, unchanged. Two
  triggers, one author.
- **Idempotency by construction, no locks.** Whole-term coverage plus
  ADR-0012's conflict-tolerant inserts and conditional updates mean a
  missed run is caught up by the next, a duplicate changes nothing, and
  two overlapping runs serialise on the unique index. No advisory or Redis
  lock, no run ledger, no counters.
- **No chunking.** The run is seconds at this scale; `durationMs` is in
  the summary; Fluid compute is verified on the Functions settings page at
  deploy (if absent, `functions: { "api/**/*.ts": { "maxDuration": 60 } }`
  — the bracketed entry filename is a glob, never key it literally).
  Revisit when a run exceeds a quarter of the limit.
- **Response.** `{ ranAt, durationMs, schedule, creators, newMisses,
  settled, failed }` — counts, not rows; 200, or 500 when any creator
  failed (so the Cron Jobs page shows the run red — Vercel never retries).
  One log line. Vercel runtime logs are the whole observability story.
- **Not this slice's job:** proposal expiry (ADR-0006 offered it; no
  clutter exists), reminders (a per-user local-time push is not
  schedulable on Hobby), notification rows.

## Considered options

- **Cron only, delete the device trigger.** Rejected: on Hobby the
  creator's own settlement and success rate would trail their week strip by
  up to ~25 h; the trigger exists, is idempotent, and costs one call.
- **Device trigger plus keeper-triggered sweeps, no cron.** Rejected: the
  user who never opens the app is the case that matters.
- **A lock** (Vercel's recommendation "for the most reliable cron jobs").
  Rejected: that advice is for jobs that count; this one reconciles, and a
  lock would guard a race that cannot corrupt anything.
- **Per-user selection by local time** ("is it 00:30 there?"). Rejected:
  unnecessary given run-time evaluation, and Hobby's hour jitter would
  break it.
- **One transaction for the whole run.** Rejected: one bad row would roll
  back everyone.
- **A time budget with a resume cursor.** Rejected for now: needs state the
  schema lacks, and an id-ordered partial run starves the same users.
- **Pro plan now.** Not needed; a config change when push timeliness
  (slice 9) asks for it.

## Consequences

- The keeper's ledger is current within the cadence and abandoned pacts
  settle; the "honest lag" ADR-0013 accepted ends. Keeper-triggered sweeps
  are struck from the roadmap: nothing is left for a keeper's device to
  trigger.
- Slice 8 writes breach and settlement rows inside `sweepCreator`'s
  transaction, attached to newly inserted misses and flipped statuses, so
  duplicate runs cannot double-write; a late run yields one breach row
  per pact with the count of newly recorded misses, not one per day.
- Slice 9 inherits `server/routes/cron.ts` and `CRON_SECRET` as the pattern
  for any further job, and the fact that local-time reminders need Pro.
- Ops: set `CRON_SECRET` on the Vercel project; `vercel crons run
  /api/cron/sweep` or the dashboard's Run button verify a deploy; Instant
  Rollback does not update crons; rotation is change-and-redeploy.
