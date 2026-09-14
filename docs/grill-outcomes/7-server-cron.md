# Grill outcome — slice 7: Accountability engine, retiring `engine.ts` for the server cron

Self-answered grilling (per `AGENT-BRIEF.md`) of prompt 7 in
`docs/grill-prompts.md`. Grounded in: the prompt's file list, `CLAUDE.md`,
`CONTEXT.md` (as integrated for slice 6 — the Check-ins section), `README.md`,
ADR-0001…0013, `docs/backend-setup.md`, the slice 4/5/6/10 outcome
paragraphs, `docs/grill-outcomes/6-check-ins.md` (binding; integrated as
ADR-0012/0013 and issues #18–#21), `docs/grill-outcomes/4-friends-edges.md`
(ADR-0011 cadence, issue #17), PRD #10, and the code as of `402d00f`
(`server/app.ts`, `server/env.ts`, `server/auth.ts`, `server/routes/pacts.ts`
+ tests, `server/lib/{dates,severance}.ts`, `server/db/schema.ts`,
`server/test/harness.ts`, `api/[[...route]].ts`, `vercel.json`,
`.env.example`, `vitest.config.ts`, `src/lib/{engine,streaks,dates,pacts,
api}.ts`, `src/store/use-store.ts`, `src/app/_layout.tsx`,
`src/screens/profile.tsx`).

Slice 6 is grilled but not implemented: `POST /pacts/sweep`, the ledger, the
creator-side trigger (`runSweep`) and the shrunken `engine.ts` (`noticesFor`)
exist as specs in #19/#20/#21. This grill starts from that state and every
decision below assumes #19–#21 land first.

Facts verified outside the repo during the session (never assumed):

- **Vercel cron jobs** (docs `last_updated` 2026-08-11 for the overview,
  quickstart and management pages; 2026-07-15 for usage & pricing). 100 cron
  jobs per project on every plan. **Hobby: once per day per job, invoked
  "anywhere between 1:00 am and 1:59 am" for `0 1 * * *`; an expression more
  frequent than daily fails deployment.** Pro/Enterprise: once per minute,
  per-minute precision. Expressions are always UTC. Vercel makes an **HTTP
  GET to the production deployment** — "only for production deployments and
  not for preview deployments" — with user agent `vercel-cron/1.0` and an
  `x-vercel-cron-schedule` header holding the expression. `CRON_SECRET` (env)
  "will be automatically sent as an `Authorization` header … with the
  `Bearer` prefix". **No retries** on failure. Delivery is best effort: a
  scheduled run can be lost ("no runtime log is created") or "invoke the
  same scheduled run more than once", and "if your cron job runs longer than
  the interval between invocations, Vercel can trigger a second instance
  while the first is still running" — the documented guidance is idempotent,
  reconciliation-based jobs, with a lock only "for the most reliable" case.
  Cron jobs do not follow redirects; a cached response is not logged; custom
  WAF rules can block them; the troubleshooting guide lists no Deployment
  Protection interaction. `vercel crons run /api/<path>` (CLI, beta)
  triggers a *deployed* cron on demand; the dashboard's Cron Jobs page lists,
  disables and shows logs. Instant Rollback does **not** update crons.
- **Vercel function duration** (docs 2026-08-24, 2026-08-14). With Fluid
  compute — "enabled by default" — Hobby default and maximum are **300 s**;
  Pro/Enterprise default 300 s, maximum 800 s. `maxDuration` for a plain
  `api/` function is set either in the file (`export const config = {
  maxDuration }`) or in `vercel.json` under `functions` with a glob key such
  as `api/**/*.ts`; the cron's duration limit "is identical to those of
  Vercel Functions".
- **Hono 4.12.25** (installed source, `dist/middleware/bearer-auth/index.js`):
  `bearerAuth({ token })` compares with `timingSafeEqual`, answers **401** for
  a missing header or wrong token (with `WWW-Authenticate`), **400** for a
  malformed header, and accepts tokens matching `[A-Za-z0-9._~+/-]+=*`. It
  throws `HTTPException`, which Hono's default `errorHandler`
  (`dist/hono-base.js`) turns into that response — no `app.onError` needed.
  Handlers and middleware run in registration order; "once a handler is
  executed, the routing process stops", so a route registered *before*
  `app.use('*', …)` is not wrapped by it.
- **Better Auth 1.6.17 bearer plugin** (installed source): on any
  `Authorization: Bearer …` it HMAC-verifies the token against the auth
  secret before treating it as a session cookie; an unrelated secret simply
  fails verification and `getSession` yields `null` — harmless, but a wasted
  hash on every cron hit if the cron route sat behind the session
  middleware.
- **Repo facts**: `server/app.ts` registers the session middleware with
  `app.use('*')` *after* the Better Auth handler and *before* the domain
  routers; `server/env.ts`'s `required(name, devFallback)` throws at boot in
  production and falls back in dev; the test harness's `api()` accepts
  arbitrary `headers`; `vercel.json` holds only `framework: null` and an
  empty `buildCommand`; `.env.example` has no `CRON_SECRET`;
  `src/lib/streaks.ts` already derives a *visual* miss from the absence of a
  seal on a closed due day (`lastSevenDays`, `currentStreak`) — a `failed`
  row adds the profile success rate (`profile.tsx`), the history ledger
  entry, the notice, and settlement, never the week-strip pip.

---

## Rounds

### Round 1 — the root: what the cron adds on top of ADR-0013

❓ **Q1 — Trigger topology.** After #20/#21 the Sweep is server code with one
trigger: the creator's device, on launch and foreground, deduped per
`(today, grace)` stamp. The cron is a second trigger of the *same* function.
Shapes: (a) **cron only** — delete `sweepPactsApi` and the stamp; `runSweep`
collapses into `refreshPacts`; (b) **cron for everyone, device trigger kept**
as the creator's fast path; (c) device trigger primary with a cron "backstop"
that only sweeps creators who have not opened the app for N days. Facts:
on Hobby the cron is daily with up to 59 minutes of jitter, so under (a) a
creator's own settlement and success rate could trail their week strip by
up to ~25 hours (the strip derives "missed" from absence and is never late;
the failed row is what the rate, the ledger screen and the notice read); the
device trigger is already built, idempotent and one request per launch;
(c) needs a last-seen column the schema does not have and buys nothing the
cron's own idempotency does not already give.

➡️ (b). The cron is the floor; the device is the fast path. Deleting a
working, idempotent trigger to save one call per launch buys nothing and
costs the creator's own immediacy on the plan the app will actually run on.

**Owner:** (b). Two triggers, one author (`sweepCreator`, Q13). The client
trigger stays exactly as #21 builds it.

---

❓ **Q2 — Cadence and the plan tiers.** Facts: Hobby → one run per day per
job, fired anywhere inside the scheduled UTC hour; Pro → per-minute.
The Sweep evaluates closedness at run time with each creator's stored zone
(ADR-0012/0013), so the cron's hour never has to *match* anyone's 00:30 —
it only bounds how late a closed day is recorded for people who do not open
the app. Options: (i) one daily job at `0 9 * * *` (the hour by which every
zone from UTC−8 to UTC+14 has closed its previous day); (ii) two daily jobs
at `0 1 * * *` and `0 9 * * *` — allowed on Hobby because each job is daily;
(iii) three (`0 17` for Asia-Pacific); (iv) Pro with `*/30 * * * *`. Lag
bounds with (ii), jitter included: Europe ≤ ~3.5 h (CEST closes 22:30 UTC →
01:00–01:59 run), US East ≤ ~4.5 h (05:30 UTC → 09:xx), US West ≤ ~1.5 h,
India ≤ ~7 h, Tokyo ≤ ~10.5 h, Auckland ≤ ~13.5 h; a third job at 17:00 UTC
would bring Auckland to ≤ ~5.5 h. Nothing is ever *skipped* — a late run
records every closed due day of the whole term — only *delayed*.

➡️ (ii). Two lines of JSON halve the worst case for the app's actual users
(Europe, the Americas) at zero code; (i) would be simpler by one line but
records a European miss at 10–12 local instead of before breakfast; (iii)
and (iv) are levers for problems the app does not have.

**Owner:** (ii): `0 1 * * *` and `0 9 * * *`, both pointing at
`/api/cron/sweep`. Add `0 17 * * *` the day an Asia-Pacific user appears;
on Pro replace all three with `*/30 * * * *` (half-hour zones close at
:00 UTC, whole-hour zones at :30 — 30 minutes covers both). Nothing is
scheduled per user, ever.

---

❓ **Q3 — Route shape and auth.** `GET /api/cron/sweep` (Vercel invokes with
GET; a POST would 404 the cron) in a new `server/routes/cron.ts`, mounted
with `app.route('/cron', cron)` **before** the `app.use('*', session)` line
so the request never reaches Better Auth's bearer plugin (Hono runs handlers
in registration order; the plugin would otherwise HMAC-check the cron secret
as a session token — harmless, pointless). Guard: Hono's own
`bearerAuth({ token: env.cronSecret })` — timing-safe comparison, 401 on
missing/wrong, 400 on malformed — rather than a hand-rolled `===` like
Vercel's sample. `CRON_SECRET` joins `server/env.ts` via `required()`:
**production boots fail without it** (the fail-fast rule of ADR-0004),
dev falls back to a fixed string like `BETTER_AUTH_SECRET` does. Generate it
with `openssl rand -hex 32`: hex is inside Hono's token charset and Vercel
warns that newlines or special characters in `CRON_SECRET` break the header.
No user-agent check (spoofable; the secret is the guard); the
`x-vercel-cron-schedule` header is logged, never branched on.

➡️ As stated.

**Owner:** Yes. One route, one middleware, one env var. A valid *user*
session is not cron auth — the route must 401 a signed-in user without the
secret (Q15).

---

❓ **Q4 — Unit of work, isolation, and the clock.** The cron selects every
Creator with at least one `active`, non-deleted pact (distinct
`creator_user_id` joined to `user.timezone`, ordered by id) and runs
`sweepCreator(creatorId, timezone, now)` for each — **one transaction per
creator**, the same unit `POST /pacts/sweep` already commits for its caller.
A creator whose sweep throws is caught, logged with the id, counted, and
never stops the loop. `now` is captured once per run and passed down (one
instant to log, deterministic to test; a run takes seconds, so a day that
closes mid-run is simply the next run's).

➡️ As stated. One giant transaction would let one bad row roll back
everyone; per-creator matches the route's existing unit and the schema's
natural partition.

**Owner:** Yes.

---

❓ **Q5 — Catch-up, duplicates, overlap.** Vercel documents all three: a run
may be silently lost, invoked twice, or overlap the next if it outlives the
interval; nothing is retried. ADR-0012/0013 already make every ledger write
`INSERT … ON CONFLICT DO NOTHING RETURNING` and every settlement a
conditional `UPDATE … WHERE status = 'active'`, with no lookback cap. So: a
missed run → the next run records every closed due day of the whole term
and settles every expired pact (only `created_at` moves, never *whether*);
a duplicate → zero rows returned, zero rows changed; two overlapping runs →
Postgres serialises the conflicting insert (the second waits on the first's
uncommitted key, then hits `DO NOTHING`) and the second conditional update
sees a non-active row. Vercel's "use a lock for the most reliable jobs" is
advice for jobs that *count*; ours *reconcile*. Options: a `pg_try_advisory_
lock` / Redis lock, a run ledger table, or nothing.

➡️ Nothing. Idempotent by construction is the whole point of ADR-0012; a
lock would be infrastructure for a race that cannot corrupt anything.

**Owner:** Agreed — no lock, no run table. The cron route's tests must
prove the duplicate case (Q15), not a comment.

---

❓ **Q6 — Duration and scale.** With Fluid compute (default for this
project's generation) a Hobby function may run 300 s. A creator costs one
list query, at most one batch insert per frequency pact and one conditional
update per settling pact — call it ≤ 10 pooled queries; 100 creators is
~1 000 queries, seconds. Options: a time budget with a cursor column so a
partial run resumes where it stopped; or no chunking, an elapsed-time
figure in the summary, and a stated revisit trigger. Also: if the project
turns out *not* to be on Fluid (legacy default 10 s, max 60 s), set
`functions: { "api/**/*.ts": { "maxDuration": 60 } }` in `vercel.json`
(brackets in `api/[[...route]].ts` are glob metacharacters — use the
`**` pattern, never the literal filename).

➡️ No chunking. A cursor needs state the schema lacks and ordering by id
would starve the same users every partial run. Record `durationMs` in the
summary; verify Fluid on the Functions settings page at deploy; revisit
when a run exceeds a quarter of the limit.

**Owner:** Agreed. The app has tens of users; the day it has ten thousand,
the cursor gets its own ADR.

---

❓ **Q7 — The forcing fact: the notices.** #21 mints the creator's local
breach and settlement notices from the `POST /pacts/sweep` *response*
(`newMisses`, `settled`) — and ADR-0013 kept the trigger creator-scoped
precisely because any other author would answer the creator's own call with
`{ newMisses: [], settled: [] }`. The cron *is* that other author, and it
authors first in exactly the case the cron exists for: the user who stayed
away three days comes back and gets no "3 misses in a row" notice at all.
Options: (a) honest silence until slice 8's server-written rows; (b) derive
notices from the **ledger delta** — on every wholesale `refreshPacts`,
`failed` rows for pacts I created whose `(pactId, date)` was not in the
previous cache are `newMisses`, and pacts I created whose status went
`active → completed | incomplete` are `settled`; feed exactly those into
#21's `noticesFor`; (c) pull slice 8's server rows forward into this slice.
Facts: the persisted cache is the previous snapshot, so the delta survives
relaunches with no watermark column; the first sync after a wipe, sign-in or
new device has an empty previous ledger and must mint nothing (no 40-notice
dump); optimistic seal rows are `completed`, never misses; a `failed` row
adopted through the seal response (`created: false`) enters the cache
outside a refresh and therefore never counts as new.

➡️ (b). A notice minted from a real server row is not fabricated data — it
is the ledger speaking. (a) regresses the one accountability moment the cron
exists for; (c) pre-writes a row shape ADR-0011 explicitly left to slice 8.
And (b) is what makes Q1's answer safe: once notices come from the record,
it no longer matters *who* knocked.

**Owner:** (b), with the first-sync suppression. The seal path adopting a
`failed` row mints nothing — the user watched the day close. Every device
mints for what it has not seen; that is the device-local inbox being
honest, and slice 8 replaces it.

---

❓ **Q8 — Keeper-perspective breach: what the cron adds.** Slice 6 gave
keepers *visibility* (the ledger travels in `GET /pacts`) and deferred
*notices*. With the cron, a kept pact's misses and settlement are recorded
whether or not its creator opens the app, so the keeper's ledger screen,
the creator's success rate and abandoned pacts' settlement are current
within the cadence — the "honest lag" ADR-0013 named ends. Keeper *notices*
still need server-written rows (slice 8). "Keeper-scoped sweeps" (a keeper's
device recording a creator's misses) are not deferred any more — they are
**unnecessary forever**: the cron sweeps every creator, and a keeper's
device has nothing to trigger.

➡️ As stated: data current, notices dark until slice 8, keeper-triggered
sweeps struck from the roadmap.

**Owner:** Agreed. The client trigger stays creator-scoped; there is no
keeper trigger to build.

---

❓ **Q9 — Escalation state.** Slice 6 decided: computed from the ledger,
never stored. In this slice the cron computes nothing about escalation —
it records rows. In slice 8 the sweep will compute trailing misses inside
the same transaction, from the ledger it just wrote, and choose the copy.

➡️ Reaffirm; nothing to add.

**Owner:** Reaffirmed. No counter column, ever.

---

❓ **Q10 — The transition: dual authors or a cutover flag?** After #21 no
client code writes a `failed` row or flips a status durably (the optimistic
goal flip reconciles to the seal response). The only duality left is two
*triggers* of one *author*, and Q5 makes that harmless. A cutover flag would
gate nothing.

➡️ Moot; no flag, no dual-author period.

**Owner:** Agreed — the prompt's question was answered by slice 6.

---

❓ **Q11 — The fate of `engine.ts`, and what proves it safe to delete.**
After #21 the file is `noticesFor` only. Slice 7 adds `ledgerDelta` beside
it. CONTEXT.md's Sweep entry says _Avoid_ "engine"; the filename is the last
place the word survives. Options: leave `engine.ts` as is; rename to
`src/lib/notices.ts` (+ `notices.test.ts`, `vitest.config.ts` include);
delete outright (impossible until slice 8 — the local inbox needs a minter).
The proof that nothing scheduler-like remains on the device: (1) no client
module writes `status: 'failed'` outside types and tests (grep-clean
acceptance criterion); (2) `server/lib/ledger.test.ts` is the executable
spec ADR-0004 promised; (3) the cron route tests prove the same
`sweepCreator` runs for everyone; (4) CLAUDE.md's "Scheduler engine" note is
replaced by a "Sweep and notices" note.

➡️ Rename now; delete in slice 8. Proof as listed.

**Owner:** Yes. `engine.ts` and `engine.test.ts` cease to exist in this
slice; `notices.ts` dies with slice 8.

---

❓ **Q12 — Test-suite ownership.** Rules: `server/lib/ledger.test.ts` (#20,
ported from the old engine tests). Trigger for one creator:
`server/routes/pacts.test.ts` (#20). Trigger for everyone:
`server/routes/cron.test.ts` (new). Client notices: `src/lib/notices.test.ts`
(renamed, plus `ledgerDelta`). Nothing about accountability rules lives in
two suites.

➡️ As stated.

**Owner:** Yes.

### Round 2 — contracts (unblocked by Round 1)

❓ **Q13 — `sweepCreator`.** The proof of "same function for everyone" is
code sharing, not prose: lift the per-creator transaction out of the
`POST /pacts/sweep` handler into `server/lib/sweep.ts` as
`sweepCreator(creatorId: string, timezone: string | null, now: Date):
Promise<{ newMisses: CheckInRow[]; settled: PactRow[] }>` — it opens its own
`db.transaction`, runs the `ledger.ts` rules, and returns what it wrote.
`POST /pacts/sweep` becomes `sweepCreator(me.id, me.timezone, new Date())`
plus the wire projection; the cron loops it. If #20's implementer already
placed the transaction in a lib function, this is a rename at most.

➡️ Yes.

**Owner:** Yes — and #20's acceptance criteria are untouched by it.

---

❓ **Q14 — Cron response and status.** Body:
`{ ranAt, durationMs, schedule, creators, newMisses, settled, failed:
[{ creatorId, error }] }` where `schedule` is the `x-vercel-cron-schedule`
header (null when curl'd), counts are integers (the cron never echoes rows —
nobody reads them), and `failed` lists isolated per-creator failures.
Status **200** when `failed` is empty, **500** otherwise — Vercel does not
retry, so the code is purely so the Cron Jobs page shows the run red. One
`console.log` line with the same summary (Vercel runtime logs are the
observability; nothing else is installed and nothing else is warranted).

➡️ As stated.

**Owner:** Yes.

---

❓ **Q15 — Cron route tests** (`server/routes/cron.test.ts`, harness prior
art): 401 with no header; 401 with the wrong secret; 401 for a signed-in
user (`asUser`) without the secret; 400 for a malformed header; 200 with
`Bearer <env.cronSecret>` (the dev fallback). Semantics: two creators in
different zones (`Pacific/Auckland`, `America/Los_Angeles`) with frequency
pacts whose closed due days are computed by `closedRequiredDays` as the
oracle — both get their misses with `timezone` = their own zone; a user who
only keeps has nothing authored *as creator*; a cancelled pact and a pending
proposal are untouched; an expired frequency pact settles; the summary
counts match; a **second run** answers zero and changes nothing; the
**creator's own `POST /pacts/sweep` after the cron** answers
`{ newMisses: [], settled: [] }` (the dual-trigger case); per-creator
isolation via `vi.mock('../lib/sweep')` making one creator throw — the
others are swept, the response is 500 and names the failed id. Route tests
assert consistency with the pure helpers, never exact dates.

➡️ Yes.

**Owner:** Yes.

---

❓ **Q16 — `ledgerDelta` semantics and placement.** Pure, in
`src/lib/notices.ts`: `ledgerDelta(previous: { pacts, checkIns }, next:
{ pacts, checkIns }, meId) → { newMisses: CheckIn[], settled: Pact[] }`.
Rules: creator-only (`creatorUserId === meId`); `newMisses` = `failed` rows
in `next` whose `pactId:date` key is absent from `previous.checkIns`;
`settled` = pacts whose status was `active` in `previous` and is `completed`
or `incomplete` in `next` (`cancelled` mints nothing — void events are slice
8's taxonomy); **empty `previous.checkIns` → empty delta** (first sync after
the v7 wipe, sign-in, or a new device). Placement: inside `refreshPacts`,
after a successful list read and before `set`, so every wholesale
replacement — launch, foreground, tab focus, post-mutation, `runSweep` —
mints exactly once (once cached, a row is never new again). `noticesFor`
keeps #21's signature and copy (breach with ≥ 3-trailing escalation computed
from `next.checkIns`; settlement verdict copy by pact type; `pact_completed`
deduped against an existing note); goal completion from the seal response
stays in `checkIn`. A `failed` row adopted through the seal response is
inserted into the cache directly, so it is never in a delta.

➡️ As stated.

**Owner:** Yes. Unit tests: empty-previous silence; new miss; existing miss;
kept pact's miss ignored; active → completed and active → incomplete; active
→ cancelled ignored; an in-flight optimistic row ignored.

---

❓ **Q17 — The client trigger under the cron.** `runSweep` stays exactly as
#21 builds it (stamp-deduped; `sweepPactsApi` best-effort, then
`refreshPacts`), except it no longer reads the sweep response — the delta
inside `refreshPacts` mints. Keep `POST /pacts/sweep`'s `{ newMisses,
settled }` response as #20 defines it: the cron's summary aggregates the
same counts, the tests assert on it, and it is the debugging surface.

➡️ Unchanged trigger; unchanged response; the client stops reading it.

**Owner:** Agreed.

---

❓ **Q18 — Config and docs.** `vercel.json`: the two `crons`. `.env.example`:
`CRON_SECRET=` with the generation command and the production-required
note. `server/env.ts`: `cronSecret`. `docs/backend-setup.md`: deploy step
gains `CRON_SECRET`, the crons note, `vercel crons run /api/cron/sweep` and
the dashboard Run button as the post-deploy check, the rollback caveat;
"Run locally" gains the curl line; "Not wired yet" shrinks to notifications
and push. README: "Sweep" — server cron for every creator (two daily UTC
runs on Hobby), device trigger as the creator's fast path, notices from the
ledger delta; "Backend status" — cron live; "Structure" — `server/routes/
cron.ts`. CLAUDE.md: the "Scheduler engine" note becomes a "Sweep and
notices" note (server owns the rules; cron + device trigger; `CRON_SECRET`
+ local curl; `server/lib/ledger.test.ts` is the spec; `notices.ts` is
interim until server rows); the status paragraph drops "cron".

➡️ All of it, in the same PRs as the code.

**Owner:** Yes.

---

❓ **Q19 — Sub-issue split.** A: server + deploy config (`sweepCreator`
extraction, `server/routes/cron.ts`, env, tests, `vercel.json`,
backend-setup docs). B: client + docs (`ledgerDelta`, the rename, README/
CLAUDE.md). B does not depend on A technically — the delta is correct with
the device trigger alone — but both depend on #20 and #21.

➡️ Two issues; independent of each other; both blocked by #20/#21.

**Owner:** Agreed.

### Round 3 — the periphery (unblocked by Round 2)

❓ **Q20 — Proposal expiry.** ADR-0006: "no proposal expiry in v1; the cron
slice can add it if clutter proves real."

➡️ No evidence of clutter; nothing added. The cron sweeps `active` rows only.

**Owner:** No.

---

❓ **Q21 — The "cron family" and reminders (slice 9's prompt).** A per-user
local-time reminder ("push at each user's `notificationTime`") is not
schedulable on Hobby: one run per job per day, fired anywhere in the hour.
The sweep cron is not a reminder scheduler and must not grow into one.

➡️ Hand-off only: slice 9 inherits `server/routes/cron.ts` + `CRON_SECRET`
as the pattern for any further job, and the fact that local-time delivery
needs Pro (a `*/15` job selecting "users whose notificationTime falls in
this window") or stays a local notification.

**Owner:** Agreed.

---

❓ **Q22 — Production-only, preview, WAF, Deployment Protection.** Crons run
on the production deployment only; previews never fire (the route can still
be curl'd there). Custom WAF rules could block `vercel-cron/1.0` — there are
none. The troubleshooting guide lists no Deployment Protection interaction;
nothing to configure.

➡️ Document; no code.

**Owner:** Noted in backend-setup.

---

❓ **Q23 — Secret rotation.** Change the env var and redeploy; Vercel reads
the value at invocation, so there is no window with two secrets.

➡️ A sentence in backend-setup.

**Owner:** Fine.

---

❓ **Q24 — Manual verification (CLAUDE.md loop).** Two throwaway accounts: A
creates a daily frequency pact naming B keeper; A does *not* open the app
across a day boundary (or the pact's start is backdated by SQL per the
CLAUDE.md deep-history note); run `curl -H "Authorization: Bearer
<CRON_SECRET>" http://localhost:8787/api/cron/sweep`; B's Keeping detail
shows the miss in the ledger; A's next launch shows the breach notice
(delta) and the success rate reflects it; a second curl reports zero.

➡️ Yes.

**Owner:** Yes.

---

❓ **Q25 — Mutual twins across zones under the cron.** Each twin is its own
row with its own creator; the cron sweeps each creator in their own zone
and settles twins independently (ADR-0006: completed twins stand).

➡️ Nothing changes.

**Owner:** Fine.

---

❓ **Q26 — The 00:30 race with a run in flight.** A run captures `now` at
00:29:59 in zone Z and reaches Z's creator at 00:30:10: yesterday reads as
open and is left for the next run. A seal at 00:29:59 and a run at
00:30:00 are the ADR-0012 race — first writer wins, the seal adopts the
`failed` row.

➡️ Accepted; no code.

**Owner:** Accepted.

Frontier empty.

---

## Decisions

1. **Two triggers, one author.** The Sweep runs on a Vercel cron for every
   Creator with an active pact; the creator's device trigger (#21) stays as
   the fast path, unchanged. Both call `sweepCreator`.
2. **Cadence (Hobby):** two daily jobs, `0 1 * * *` and `0 9 * * *` UTC,
   both at `/api/cron/sweep`. Levers, config-only: `0 17 * * *` for
   Asia-Pacific; on Pro, `*/30 * * * *` replaces them. Nothing is scheduled
   per user.
3. **Route:** `GET /api/cron/sweep` in `server/routes/cron.ts`, mounted
   before the session middleware.
4. **Auth:** Hono `bearerAuth({ token: env.cronSecret })`; `CRON_SECRET`
   required in production (boot fails without it), dev fallback; generate
   with `openssl rand -hex 32`. No user-agent check. A user session is not
   cron auth.
5. **Unit of work:** one transaction per creator; failures isolated,
   logged, counted; one `now` per run.
6. **Idempotency by construction:** no lock, no run ledger; missed,
   duplicate and overlapping runs are proven harmless by tests.
7. **No chunking;** `durationMs` in the summary; verify Fluid compute at
   deploy (else `functions: { "api/**/*.ts": { "maxDuration": 60 } }`);
   revisit at a quarter of the limit.
8. **Notices derive from the ledger delta** (`ledgerDelta` in
   `refreshPacts`), not from the sweep response; first sync mints nothing;
   seal-adopted `failed` rows mint nothing; each device mints for what it
   has not seen — interim until slice 8's server rows.
9. **Keeper perspective:** ledger current within the cadence; keeper
   notices wait for slice 8; keeper-triggered sweeps are struck (never
   needed).
10. **Escalation** stays computed from the ledger, never stored; the cron
    computes none in this slice.
11. **No dual-author period, no cutover flag** — moot after #21.
12. **`engine.ts` → `notices.ts`** (`noticesFor`, `ledgerDelta`);
    `engine.test.ts` → `notices.test.ts`; `vitest.config.ts` updated; the
    word "engine" leaves the codebase. Deletion proof: grep-clean client
    (no `status: 'failed'` writes outside types/tests), `ledger.test.ts` as
    spec, the cron tests, the CLAUDE.md note.
13. **Test ownership:** rules in `server/lib/ledger.test.ts`; one creator in
    `pacts.test.ts`; everyone in `server/routes/cron.test.ts`; notices in
    `src/lib/notices.test.ts`.
14. **`sweepCreator(creatorId, timezone, now)`** in `server/lib/sweep.ts`
    owns the per-creator transaction; `POST /pacts/sweep` is a thin wrapper.
15. **Cron response** `{ ranAt, durationMs, schedule, creators, newMisses,
    settled, failed }` (counts, not rows); 200, or 500 when any creator
    failed; one log line.
16. **Cron test matrix** as in Q15, including the duplicate run, the
    creator-route-after-cron case, and per-creator isolation.
17. **`POST /pacts/sweep`'s response is kept** as #20 defines it; the client
    stops reading it.
18. **Config and docs:** `vercel.json` crons, `.env.example`, `server/env.ts`,
    backend-setup (deploy, local curl, `vercel crons run`, rollback and
    rotation notes, "Not wired yet"), README, CLAUDE.md.
19. **Two sub-issues:** A server + deploy config; B client + docs;
    independent of each other, both blocked by #20 and #21.
20. **No proposal expiry.**
21. **The sweep cron is not a reminder scheduler**; slice 9 inherits the
    route pattern and the Hobby constraint.
22. Production-only crons, no preview runs, no WAF rules, no Deployment
    Protection work — documented, no code.
23. Secret rotation = change env + redeploy.
24. Manual two-account verification as in Q24.
25. Mutual twins settle independently, each in its creator's zone —
    unchanged.
26. The in-flight-run boundary case is accepted; the seal-vs-sweep race is
    ADR-0012's.

ADR-0013 is **extended** by ADR-0021 (was `draft-7-cron-sweeps-everyone`;
its "device-triggered until the cron" clause becomes "cron for everyone;
device as fast path"). ADR-0001's deferred "Vercel cron jobs hitting Hono routes"
item is fulfilled, not amended.

---

## Proposed ADRs

Two durable decisions earn ADRs. Drafted as `docs/adr/draft-7-<slug>.md`
and integrated as ADR-0021 and ADR-0022 (see `## Integrated`).

### ADR-0021 — `docs/adr/0021-cron-sweeps-everyone.md` (was `draft-7-cron-sweeps-everyone`)

```markdown
# ADR 0021: The Sweep runs on a Vercel cron for every Creator — the device trigger stays as the fast path; idempotent by construction, no locks, no chunking

Date: 2026-09-14
Status: accepted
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
```

### ADR-0022 — `docs/adr/0022-accountability-events-derive-from-the-ledger.md` (was `draft-7-accountability-events-derive-from-the-ledger`)

```markdown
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
```

---

## CONTEXT.md additions

Amend **Sweep** (under `## Check-ins`):

**Sweep**:
The pass that closes the books: records a Miss for every closed due day
without a seal and settles pacts whose term has closed. Server code with two
triggers and one author: the Cron runs it for every Creator with an active
pact, and a Creator's own device runs it for their pacts on launch as the
fast path. Safe to run any number of times, from either trigger, overlapping
or not. _Avoid_: "reconcile" (the old engine's word), "engine", "scheduler".

Add after **Sweep**:

**Cron**:
The scheduled server trigger of the Sweep — Vercel cron jobs calling
`GET /api/cron/sweep` with the `CRON_SECRET`, twice a day in UTC. It
triggers; it does not decide: closedness is judged at run time in each
Creator's timezone, so no run is ever scheduled "at someone's 00:30", and a
late, lost or doubled run only moves *when* a Miss is recorded, never
*whether*. _Avoid_: "scheduler" (nothing is scheduled per user), "job" in
copy.

Existing entries stand; **Miss** already says "recorded by the Sweep — never
by a person".

---

## PRD draft

**Title:** PRD: the Sweep on a server cron — every Creator swept, `CRON_SECRET` route, ledger-derived notices, `engine.ts` retired (slice 7)

PRD from the 2026-09-14 grilling session on slice 7 (see
`docs/grill-outcomes/7-server-cron.md` for the full record). Decisions are
recorded durably in ADR-0021 (the cron as the universal trigger — cadence,
auth, idempotency, isolation; extends ADR-0013) and ADR-0022 (notices
derive from the record, never from the trigger; `engine.ts` retires as
`notices.ts`); domain vocabulary in `CONTEXT.md` (Sweep amended, Cron
added). Builds on ADR-0012/0013 and issues #19–#21, which must land first.

### Problem Statement

After slice 6 the accountability rules are server code, but they only run
when a creator opens their own app. The person who stops opening My Pact —
the exact person accountability exists for — accrues no recorded misses,
their abandoned pact never settles, their keeper's ledger shows a clean
record that is a lie of omission, and their success rate is frozen. There
is no scheduler of any kind on the server; `vercel.json` declares no cron;
the interim client scheduler survives as a file still named `engine.ts`.
And the moment a server cron does record misses first, slice 6's notice
minting — fed by the creator's own sweep response — goes silent for
precisely the user who stayed away.

### Solution

The Sweep becomes universal. A `CRON_SECRET`-guarded `GET /api/cron/sweep`,
invoked twice a day by Vercel cron, runs the very same per-creator function
the device already triggers — `sweepCreator` — for every creator with an
active pact, one transaction each, failures isolated and reported. Missed,
duplicated and overlapping runs are harmless by construction (whole-term
coverage, conflict-tolerant inserts, conditional updates): no locks, no run
ledger, no chunking. The creator's device trigger stays as the fast path.
Notices stop depending on who triggered the sweep: the client derives its
interim breach and settlement notices from the ledger delta of every
refresh, so a cron-recorded miss reaches the creator's inbox on their next
launch. `engine.ts` is renamed to what it is, `notices.ts`, and the
executable spec of the rules is the server's test suite.

### User Stories

1. As a creator who stopped opening the app, I want my missed days recorded and my expired pact settled anyway, so that my record is true whether or not I look at it.
2. As a keeper, I want a kept pact's misses to appear within hours of the day closing even when its creator never opens the app, so that I can witness a lapse while it is still happening.
3. As a creator returning after days away, I want the breach notice for the misses recorded in my absence, so that the app tells me what the record already says.
4. As a creator who opens the app every morning, I want my own ledger closed the moment I open it, so that the cron's cadence never delays what I see about myself.
5. As a creator, I want a cron run that is late, lost, doubled or overlapping to change nothing already recorded, so that the platform's best-effort delivery can never corrupt my ledger.
6. As the operator, I want the cron route to refuse every caller without the secret — including a signed-in user — so that nobody can trigger sweeps at will.
7. As the operator, I want production to refuse to boot without `CRON_SECRET`, so that a misconfigured deploy fails loudly instead of running an unguarded cron.
8. As the operator, I want each run to report how many creators it swept, how many misses and settlements it recorded, how long it took, and which creators failed — and to show red in the Cron Jobs page when any did — so that the runtime logs are the whole monitoring story.
9. As the operator, I want a failing creator to be skipped and reported rather than to abort the run, so that one bad row never stops everyone else's books from closing.
10. As the operator, I want to trigger the sweep locally with curl and on production with `vercel crons run`, so that a deploy can be verified without waiting for the schedule.
11. As a creator of a mutual pact, I want each twin swept in its own creator's timezone, so that my partner's zone never decides my deadline.
12. As a user with two devices, I want each device to show the notices it has not shown yet, so that a miss is never silently swallowed on one of them (one per device until notifications are server-side).
13. As a new sign-in or a device after a wipe, I want the first sync to mint no backlog of notices, so that I am not greeted by forty old misses.
14. As a reader of the code and docs, I want no file, note or README section named "engine", so that the vocabulary matches CONTEXT.md and the server's tests are unmistakably the spec.

### Implementation Decisions

**Schema / migration.** None.

**Server — `server/lib/sweep.ts` (ADR-0021).**
`sweepCreator(creatorId: string, timezone: string | null, now: Date):
Promise<{ newMisses: CheckInRow[]; settled: PactRow[] }>` — the per-creator
transaction from #20 lifted out of the route handler: opens `db.transaction`,
runs `server/lib/ledger.ts`'s rules over `sealableDates(timezone ?? 'UTC',
now)`, batch-inserts `failed` rows conflict-tolerantly, settles with
conditional updates, returns what it wrote. `POST /pacts/sweep` becomes
`sweepCreator(me.id, me.timezone, new Date())` plus the wire projection; its
response `{ newMisses, settled }` and its tests are unchanged.

**Server — `server/routes/cron.ts`.** `cron.get('/sweep', bearerAuth({ token:
env.cronSecret }), handler)`. Handler: `now = new Date()`; select distinct
`(pacts.creatorUserId, user.timezone)` for `status = 'active' AND deleted_at
IS NULL`, ordered by creator id; for each, `try { sweepCreator } catch {
failed.push({ creatorId, error: message }); console.error(…) }`; respond
`{ ranAt: now.toISOString(), durationMs, schedule:
c.req.header('x-vercel-cron-schedule') ?? null, creators, newMisses,
settled, failed }` with status 200 when `failed` is empty, else 500; one
`console.log` line with the summary. Mount in `server/app.ts` with
`app.route('/cron', cron)` **above** the `app.use('*', session)` middleware
(Hono registration order) so the secret never reaches Better Auth's bearer
plugin. No user-agent check.

**Server — `server/env.ts`.** `cronSecret: required('CRON_SECRET',
'mypact-dev-cron-secret-never-use-in-production')`.

**Deploy config.** `vercel.json` gains `"crons": [{ "path": "/api/cron/sweep",
"schedule": "0 1 * * *" }, { "path": "/api/cron/sweep", "schedule":
"0 9 * * *" }]`. No `functions` block unless the Functions settings page
shows Fluid compute off, in which case `"functions": { "api/**/*.ts": {
"maxDuration": 60 } }`. `.env.example` gains `CRON_SECRET=` (comment:
`openssl rand -hex 32`; required in production; dev fallback in
`server/env.ts`).

**Client — `src/lib/notices.ts` (ADR-0022).** `git mv src/lib/engine.ts src/lib/notices.ts` and
`engine.test.ts → notices.test.ts`; update `vitest.config.ts`'s include and
every import. Add `ledgerDelta(previous: { pacts: Pact[]; checkIns:
CheckIn[] }, next: { pacts: Pact[]; checkIns: CheckIn[] }, meId: string):
{ newMisses: CheckIn[]; settled: Pact[] }`: creator-only; `newMisses` =
`failed` rows in `next` whose `pactId:date` key is absent from
`previous.checkIns`; `settled` = pacts `active` in `previous` and
`completed | incomplete` in `next`; empty `previous.checkIns` → empty delta.
`noticesFor` keeps #21's signature and copy.

**Client — `src/store/use-store.ts`.** `refreshPacts`: after a successful
`listPacts` and normalization, compute `ledgerDelta({ pacts, checkIns },
{ pacts: next, checkIns: nextCheckIns }, meId)` on the pre-`set` state (the
in-flight-row exception from #21 stays), mint via `noticesFor`, and `set`
pacts, check-ins and notifications together. `runSweep` is unchanged except
it no longer reads the sweep response. `checkIn`'s adoption of a `failed`
server row (`created: false`) mints nothing.

**Docs.** README: "Sweep" — server cron for every creator (two daily UTC
runs on Hobby, device trigger as the creator's fast path, notices from the
ledger delta until notifications are server-side), "Backend status" (cron
live; only notifications and push remain), "Structure" (`server/routes/
cron.ts`). CLAUDE.md: replace the "Scheduler engine" bullet with a "Sweep
and notices" bullet (server owns the rules; `GET /api/cron/sweep` +
`CRON_SECRET`; local curl; `server/lib/ledger.test.ts` is the spec;
`src/lib/notices.ts` is interim until server rows) and drop "cron" from the
status paragraph. `docs/backend-setup.md`: "Run locally" gains the curl
line; "Deploy to Vercel" gains `CRON_SECRET`, the crons note, the
post-deploy `vercel crons run /api/cron/sweep` / dashboard Run check, and
the notes that crons run on production only, that Instant Rollback does not
update them, and that rotation is change-and-redeploy; "Not wired yet"
shrinks to notifications and push.

**Notifications: none.** No server rows; slice 8 owns them and inherits the
event list (Hand-offs).

### Testing Decisions

A good test invokes the route, asserts status and shape, then asserts a
subsequent list read reflects the write; route tests assert consistency
with the pure helpers (`closedRequiredDays`, `sealableDates`), never exact
dates.

- **`server/routes/cron.test.ts`** (harness prior art; `api('/cron/sweep',
  { headers: { Authorization: `Bearer ${env.cronSecret}` } })`): 401 with no
  header; 401 with the wrong secret; 401 for a signed-in user (`asUser`)
  without the secret; 400 for a malformed header; 200 with the dev secret.
  Two creators in `Pacific/Auckland` and `America/Los_Angeles` with
  frequency pacts started days ago receive misses for exactly
  `closedRequiredDays` in their own zone, rows carrying their own `timezone`;
  a keeper-only user has nothing authored as creator; a cancelled pact and
  a pending proposal are untouched; an expired frequency pact settles;
  summary counts match the rows; a second run answers zero counts and
  changes nothing; the first creator's own `POST /pacts/sweep` afterwards
  answers `{ newMisses: [], settled: [] }`; with `vi.mock('../lib/sweep')`
  making one creator throw, the others are swept, the status is 500 and
  `failed` names the id.
- **`server/routes/pacts.test.ts`**: unchanged by the extraction (proves
  `sweepCreator` is a refactor).
- **`src/lib/notices.test.ts`**: `ledgerDelta` — empty-previous silence; a
  new miss; an existing miss; a kept pact's miss ignored; active →
  completed and active → incomplete; active → cancelled ignored; an
  optimistic `completed` row ignored — plus #21's `noticesFor` cases.
- **Manual verification** on the real stack per CLAUDE.md: account A
  creates a daily pact naming B keeper and leaves a closed due day unsealed
  (cross a midnight, or backdate `start_date` by SQL); `curl -H
  "Authorization: Bearer <CRON_SECRET>" http://localhost:8787/api/cron/
  sweep`; B's Keeping detail shows the miss; A's next launch shows the
  breach notice and the success rate; a second curl reports zero; a wrong
  secret is 401.

### Out of Scope

- **Notifications** (slice 8): server rows for misses, settlements and
  completions; keeper nudges; the proposal/void taxonomy. **Push** (slice
  9), including any reminder job.
- Proposal expiry; a run ledger, locks, chunking or a resume cursor;
  keeper-triggered sweeps (struck, not deferred); a Pro-plan cadence.
- Deleting `notices.ts` (slice 8).

### Further Notes

- Accepted, not gaps: on Hobby a closed day is recorded up to ~13.5 h late
  for Asia-Pacific creators who do not open the app (a third daily job is
  the lever); until slice 8 a two-device user sees one notice per miss per
  device; the first sync after a wipe mints no backlog.
- Use the CONTEXT.md vocabulary: Sweep, Cron, Creator, Keeper, Miss,
  Settlement, Ledger. "Engine", "reconcile" and "scheduler" are retired.

### Suggested sub-issue split

1. **Server + deploy config: `sweepCreator`, `GET /api/cron/sweep`,
   `CRON_SECRET`, crons in `vercel.json`, backend-setup docs** —
   `server/lib/sweep.ts` extraction (pacts tests unchanged),
   `server/routes/cron.ts` + mount order, `server/env.ts`, `.env.example`,
   `vercel.json`, `docs/backend-setup.md`, `server/routes/cron.test.ts`.
   Blocked by #20 (the sweep) and #19.
2. **Client + docs: ledger-delta notices, `engine.ts` → `notices.ts`,
   README/CLAUDE.md** — `ledgerDelta` + tests, `refreshPacts` minting,
   `runSweep` no longer reads the response, the rename and
   `vitest.config.ts`, README "Sweep"/"Backend status"/"Structure",
   CLAUDE.md note. Blocked by #21 (and #20). Independent of sub-issue 1.

---

## Outcome paragraph

**Outcome:** grilled to twenty-six decisions; ADR-0021 (the Sweep on a
Vercel cron for every Creator, extending ADR-0013) and ADR-0022
(accountability notices derive from the ledger, never from the trigger)
record the durable ones, CONTEXT.md's Sweep entry is amended and gains Cron,
and PRD #32 (`ready-for-agent`, sub-issues #33 server + deploy config, #34
client + docs) carries the spec. The Sweep becomes universal: `GET /api/cron/sweep`,
guarded by Hono's timing-safe `bearerAuth` on `CRON_SECRET` (required in
production, dev fallback) and mounted ahead of the session middleware, loops
the very function `POST /pacts/sweep` runs — `sweepCreator` — over every
Creator with an active pact, one transaction each, failures isolated and
reported (500 when any). Vercel facts set the cadence: Hobby allows daily
jobs with hour-level jitter, so two daily UTC jobs (01:00, 09:00) bound the
lag to a few hours for Europe and the Americas; a third job or a Pro `*/30`
cron are config-only levers. The device trigger stays as the creator's fast
path — dual triggers are harmless because catch-up, duplicate and
overlapping runs are idempotent by construction (whole-term coverage,
conflict-tolerant inserts, conditional updates): no locks, no run ledger,
no chunking, no counters, no proposal expiry. The forcing fact — a cron that
authors misses first silences the creator's own notice — moved notice
minting off the sweep response: notices derive from each refresh's ledger
delta, `engine.ts` retires as `notices.ts`, the dual-author question is
moot, and `server/lib/ledger.test.ts` plus the cron route tests are the
executable spec. Keeper visibility is current within the cadence; keeper
nudges wait for slice 8, which inherits the event list. Feeds slice 9: the
cron route pattern, and the fact that local-time reminders are not
schedulable on Hobby.

---

## Hand-offs

**Slice 8 — notifications (inherits the most; stated crisply):**

- **Who writes rows:** the writer of the change, in the same transaction —
  `sweepCreator` for misses and settlements, the seal route for goal
  completion. Never a trigger, never the client. Because rows attach to
  *newly inserted* misses and *flipped* statuses, duplicate or overlapping
  cron runs cannot double-write, and a late run yields one breach row per
  pact with the count of newly recorded misses (the engine's "N days went
  unsealed" copy), not one per day.
- **The events the Sweep emits**, per creator, per run: (1) **miss** — per
  pact with ≥ 1 newly recorded `failed` row: recipients the Creator and the
  Keeper (the keeper nudge that has been dark since slice 5 lights here);
  escalation = trailing consecutive misses computed from the ledger inside
  the transaction, ≥ 3 → the urgent copy; (2) **settlement** — per pact the
  sweep flipped `active → completed | incomplete`: Creator and Keeper; the
  sweep's belt-and-braces goal completion counts as a settlement. The seal
  route emits (3) **goal completed** — Creator and Keeper. Nothing is
  emitted for cancels, voids, proposals or pending rows (those are user
  actions in slice 8's proposal/void taxonomy), and nothing for rest days.
- **Escalation is computed, never stored** (ADR-0013) — compute it where
  you write the row.
- **Client side:** `src/lib/notices.ts` (`ledgerDelta`, `noticesFor`) is
  deleted when `GET /notifications` lands; the badge/inbox cadence is
  ADR-0011's launch/foreground/tab-focus/post-mutation hooks — the cron
  never notifies a client; the next refresh does.
- **Keeper-scoped sweeps** are struck, not deferred: the cron sweeps every
  creator, so there is nothing for a keeper's device to trigger.

**Slice 9 — push:**

- `server/routes/cron.ts` + `CRON_SECRET` is the pattern for any further
  job; add routes there, keep them idempotent, never add a lock.
- **Per-user local-time reminders are not schedulable on Hobby** (one run
  per job per day, fired anywhere in the hour). Either the local
  notification stays the reminder (today's `src/lib/reminders.ts`), or the
  plan is Pro with a `*/15 * * * *` job selecting users whose
  `notificationTime` falls in the window. Decide there; do not fold it into
  the sweep.
- The sweep's per-run miss/settlement events (above) are the natural push
  triggers; the cron's cadence bounds their timeliness (≤ ~3.5 h Europe,
  ≤ ~4.5 h Americas on the two-job Hobby schedule).

**Slice 1 — auth hardening:** the cron route is outside Better Auth's
limiter and outside the session middleware by design; its guard is the
secret alone. No rate limiting is warranted (two calls a day, 401 otherwise).

**Slice 3 — profile:** the stored timezone now decides deadlines for users
who never open the app — the fire-and-forget launch PATCH deserves the
reliability that slice asks about.

**Ops:** set `CRON_SECRET` before the first production deploy (boot fails
without it); verify with `vercel crons run /api/cron/sweep`; Instant
Rollback leaves crons on the old schedule; rotation is change-and-redeploy.

---

## Integrated

Integrated 2026-09-14.

- ADRs: ADR-0021 (`docs/adr/0021-cron-sweeps-everyone.md`), ADR-0022
  (`docs/adr/0022-accountability-events-derive-from-the-ledger.md`).
  ADR-0013 gained a one-line "Extended by ADR-0021" note; ADR-0001's
  deferred cron item is fulfilled, not amended.
- CONTEXT.md: `## Check-ins` — **Sweep** amended (two triggers, one author;
  _Avoid_ gains "scheduler"), **Cron** added after it. Every other entry
  unchanged.
- GitHub issues (all `ready-for-agent`): PRD #32; sub-issues #33 (server +
  deploy config: `sweepCreator`, `GET /api/cron/sweep` behind
  `CRON_SECRET`, crons in `vercel.json`, backend-setup docs — blocked by
  #20 and #19), #34 (client + docs: ledger-delta notices, `engine.ts` →
  `notices.ts`, README/CLAUDE.md — blocked by #21 and #20). #33 and #34
  are independent of each other. README, CLAUDE.md, `vercel.json` and the
  code are untouched by this integration — those issues change them.
- `docs/grill-prompts.md` slice 7 marked ✅ COMPLETED 2026-09-14.

### ADR slug → number map (for the slice 8 grill / integrator)

| Draft slug (as referenced by the slice 8 grill) | ADR |
| --- | --- |
| `draft-7-cron-sweeps-everyone` | ADR-0021 — `docs/adr/0021-cron-sweeps-everyone.md` |
| `draft-7-accountability-events-derive-from-the-ledger` | ADR-0022 — `docs/adr/0022-accountability-events-derive-from-the-ledger.md` |

Next free ADR number after this integration: 0023.
