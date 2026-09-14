# Grill outcome — slice 6: Check-ins, sealing against the server

Self-answered grilling (per `AGENT-BRIEF.md`) of prompt 6 in
`docs/grill-prompts.md`. Grounded in: the prompt's file list, `CLAUDE.md`,
`CONTEXT.md`, `README.md`, ADR-0001…0008, `docs/backend-setup.md`, the slice
5 and 10 outcome paragraphs, PRD #10 and issues #11–#13, and the code as of
`402d00f` (`server/routes/pacts.ts` + tests, `server/lib/dates.ts`,
`server/lib/severance.ts`, `server/db/schema.ts`, `drizzle/*.sql`,
`src/store/use-store.ts`, `src/lib/{engine,streaks,dates,pacts,friends}.ts`,
`src/screens/{home,pacts,profile}.tsx`, `src/app/pact/[id].tsx`,
`src/components/{pact-card,goal-log-sheet,ui/seal-button}.tsx`,
`src/app/_layout.tsx`, `vitest.config.ts`, `server/test/harness.ts`).

Facts verified outside the repo during the session (never assumed):

- **Postgres / drizzle 0.45.2.** `INSERT … ON CONFLICT (…) DO NOTHING
  RETURNING *` returns **zero rows** on conflict (checked on a temp table in a
  rolled-back transaction against the local Supabase Postgres). The
  `check_ins_pact_user_date_unique` index in `drizzle/0000_*.sql` has **no
  `WHERE` predicate**, so a soft-deleted row still blocks re-insertion
  (SQLSTATE 23505 reproduced). Drizzle exposes
  `.onConflictDoNothing({ target })` on pg inserts.
- **Node 24 `Intl.DateTimeFormat`** with `hourCycle: 'h23'` yields `hour`
  `00` at local midnight in any IANA zone via `formatToParts` — enough for a
  server-side "minutes since local midnight".
- **Vercel cron (docs last updated 2026-08-11).** Hobby: 100 crons, minimum
  interval once per day, precision per-hour (an expression `0 1 * * *` fires
  anywhere in 01:00–01:59), expressions more frequent than daily fail
  deployment. Pro/Enterprise: once per minute, per-minute precision. Cron
  expressions are always UTC. Invocations are `GET`s with UA
  `vercel-cron/1.0`; `CRON_SECRET` (env) is sent as
  `Authorization: Bearer <secret>`. Failed runs are **not retried**; delivery
  is best-effort and "can occasionally invoke the same scheduled run more
  than once" — Vercel's own guidance is idempotent, reconciliation-based
  jobs. Overlapping runs are possible if a run outlives its interval.
- **No offline-detection dependency is installed** (`@react-native-community/
  netinfo`, `expo-network` absent); the client identifies a network failure
  as `ApiError` with `status === 0`.

---

## Rounds

### Round 1 — the root of the tree

❓ **Q1 — Whose clock is truth?** The prompt's plan has the client send
`{ date, progressValue, timezone }` and the server validate the date against
the *client-supplied* timezone — spoofable by construction. Options:
(a) server clock + the user's **stored** IANA timezone (already device-owned:
`_layout.tsx` PATCHes it on every launch; `routes/pacts.ts` already anchors
pact dates with `todayInTimezone(me.timezone)`); the client sends only
`date` (which open day it is sealing) and `progressValue`; the row's
`timezone` column is filled from the stored zone. (b) Trust a client
timezone in the body. (c) Anti-cheat: server picks the date, no client
choice, so cheating needs a timezone change on the account.

➡️ (a). Streak cheating is not in the threat model: the only person a user
can deceive is themselves and a friend who volunteered to witness. The one
lever left — changing the phone's timezone to re-open yesterday — costs more
than it pays and is recorded on the row. No anti-cheat machinery.

**Owner:** (a), exactly. Record the zone per row for the audit trail and
nothing more. `timezone` leaves the request body.

---

❓ **Q2 — The grace window as a server rule.** `src/lib/dates.ts`'s
`gracePeriodKey()` says yesterday is still sealable during 00:00–00:29:59
local. The server needs the same judgement without the device clock.
Proposal: a pure `sealableDates(now, timezone)` next to `todayInTimezone`
returning `[today]` or `[today, yesterday]` when local minutes-since-midnight
< 30 (`Intl` h23 parts). Vocabulary: a day is **open** while it is in that
set and **closed** afterwards. The client keeps `gracePeriodKey` for the UI;
the server is the judge and a server "closed" is a rollback on the client.
Keep 30 minutes, or widen?

➡️ Keep 30 minutes (the README spec; widening is a coin-flip with no
evidence) and make open/closed the vocabulary every later rule uses.

**Owner:** Yes. `sealableDates` is the single definition of "open"; the cron
inherits it. 30 minutes stays.

---

❓ **Q3 — Resolve the backfill contradiction.** README: "no backfill beyond
7 days" (i.e. up to 7 days allowed). Store: today + grace only. `canBackfill`
(engine.ts:218) embodies the README rule and is never called. One answer:
(a) no backfill ever — today + grace only, delete `canBackfill`, rewrite the
README; (b) wire the 7-day rule.

➡️ (a). A seal is a witnessed daily act; a seal pressed on Thursday for
Monday witnesses nothing. Mechanically, backfill would have to flip a
`failed` row the sweep already recorded (immutability) and un-send its
breach notice. The store has enforced today+grace since the beginning; the
README is the thing that is wrong.

**Owner:** (a). No backfill, full stop. `canBackfill` is deleted; the README
rule becomes "a day closes at 00:30 the next morning; a missed day stays
missed".

---

❓ **Q4 — Immutability, including mis-taps and second goal logs.** Confirm
as product: no un-seal, no editing `progressValue`, **one row per pact per
day for both shapes** (the store already refuses a second goal log the same
day; the `SealButton` wiggles instead of re-firing once `done`). Fact: the
unique index is not partial, so `check_ins.deleted_at` cannot support
"un-seal then re-seal" — a tombstone would block the re-seal with 23505. So
`deleted_at` on check-ins is dead weight either way.

➡️ Confirm. A wax seal, once pressed, is pressed. Leave `deleted_at` unused
and documented rather than spend a migration removing it; if un-seal ever
ships it needs a partial index anyway, and that ADR can drop or keep the
column then.

**Owner:** Confirmed, mis-taps included — the seal sits behind a row tap or
a value pick in the goal sheet; that is enough friction. One row per day for
goal pacts too: the sheet's increments exist for one honest log, not a
running tally.

---

❓ **Q5 — Offline sealing: THE daily action.** Options: (a) online-only,
optimistic: local row + immediate POST; on failure roll the row back and say
so ("Couldn't reach the server — your seal isn't on the record yet"); (b) a
persisted outbox flushed on foreground/launch; (c) an outbox whose flush
carries a client `sealedAt` the server trusts. Facts: ADR-0004 is "online
required for writes"; the slice-5 outcome hands over "unique-index
idempotent optimistic sealing", not a queue; no network-state dependency
exists; under Q2 a queued seal flushed after 00:30 is *rejected* — the user
would watch a seal they believed in vanish hours later, which is strictly
worse than a failed tap; (c) is exactly the trusted-client-clock Q1
declined, and unverifiable.

➡️ (a). The grace window is the slack; the unique index makes a retry after
a dropped response idempotent (Q10); failing loudly at tap time is the
honest experience.

**Owner:** (a). No outbox. A subway ride ends before 00:30.

---

❓ **Q6 — The forcing fact: what happens to `failed` rows.** Once `checkIns`
becomes a server-replaced read cache (the friends/pacts idiom: `refreshPacts`
replaces wholesale), every local `failed` row the engine records is wiped by
the next refresh. Consequences today: breach notices re-fire every day
(they dedupe on the presence of failed rows), the profile's success rate
becomes seals/(seals+0) = 100 %, the history ledger loses "missed", and the
keeper's ledger never shows a miss. Options: (a) the client keeps computing
misses and POSTs `failed` rows (needs a batch endpoint; the rule lives on the
client one more slice; the same trust bound as the interim `/settle`);
(b) derive misses from absence and record no `failed` rows until the cron
(`lastSevenDays`/`currentStreak` already derive; the ledger and success rate
would need derived-miss functions; notification dedupe loses its basis; the
cron slice introduces failed rows plus their catch-up); (c) move the miss and
settlement rules server-side **now** as pure functions under unit test, and
expose them as `POST /pacts/sweep` — triggered by the creator's device until
the cron triggers it for everyone.

➡️ (c). ADR-0004 names the end-state: "the scheduler rules live exactly
once, server-side, and the cron's test suite is the executable spec". The
data is server-side after this slice; the rules that read it should follow
in the same slice, or the engine and the server disagree about the same
ledger for one more slice. (c) is also the smallest total code: one route
and one pure module instead of a batch endpoint plus a client rule plus a
server validator for client-authored misses.

**Owner:** (c). The scope grows past the prompt's plan, but the plan was
written before the wipe-on-refresh fact was on the table. Server computes,
server writes, the device merely knocks.

---

❓ **Q7 — Keeper reads: endpoint shape.** Full transparency is decided. (a)
Extend `GET /pacts` with `checkIns` for every returned pact, both roles;
(b) `GET /pacts/:id/check-ins`; (c) `GET /check-ins`. Facts: no single-pact
GET exists by decision (the detail screen reads the cache); the store holds
one flat `checkIns` array consumed by `streaks.ts` for both roles; worst
plausible volume ≈ 20 pacts × 90 rows ≈ 1,800 rows, a couple of hundred KB.

➡️ (a). One read, one normalizer, one in-flight guard, and the shelf and
its ledger always come from the same snapshot. Split into (b) only if the
payload ever becomes a measured problem.

**Owner:** (a). Pagination is a non-problem here for the same reason it is
one for `GET /friends` (slice 4).

---

❓ **Q8 — Device-local history at first sync.** The slice-5 hand-off left
"reconciling device-local check-ins" open. Options: upload local `completed`
rows for active server pacts (past dates — Q3 makes them unsealable, and
the server cannot verify them), upload engine-minted `failed` rows too, or
discard (persist v7, the v4/v5/v6 precedent).

➡️ Discard. Nothing device-local is verifiable; the server ledger starts
here; the interim sweep re-derives misses for the whole term from the
server's own records.

**Owner:** v7 wipe. The pre-slice local history never becomes visible to a
keeper — it never existed on the server.

### Round 2 — contracts (unblocked by Q1–Q8)

❓ **Q9 — The seal endpoint.** `POST /pacts/:id/check-ins`, body
`{ date: 'YYYY-MM-DD', progressValue?: number }`. Validation matrix: 401
anonymous; 404 unknown/soft-deleted pact; 403 anyone but the **creator**
(keeper and outsider alike — only creators seal, ADR-0006 twins seal their
own row); 409 pact not `active` (pending proposal, cancelled, completed,
incomplete); 400 malformed date / `progressValue` rules (goal: finite
number > 0 required; frequency: must be absent); 409 date not open (closed
or future — "That day has closed — seals land by 00:30 the next morning");
409 date outside `[startDate, endDate]`; 409 not a due weekday (frequency
pacts; goal pacts accept any day in term). Row `timezone` = caller's stored
zone. 201 `{ checkIn, pact, created: true }`.

➡️ As stated, including the due-weekday rule: the UI never offers a rest
day, the sweep's settlement counts sealed/required, and a rest-day seal
would inflate it — the server refuses what the UI never offers.

**Owner:** Yes, the whole matrix. Explicit `date` stays required (the grace
row on Home already passes it).

---

❓ **Q10 — Idempotency and the 00:30 race.** Insert with
`ON CONFLICT (pact_id, user_id, date) DO NOTHING RETURNING *`. Zero rows
back means "already on the record": select the existing row and answer 200
`{ checkIn: existing, pact, created: false }` — **whatever its status**. The
client adopts the server row. This one idiom covers double taps, a retry
after a dropped response, two devices, and the race the prompt asks about:
seal validated open at 00:29:59.99, sweep inserted `failed` at 00:30:00.00,
seal insert conflicts → the existing `failed` row comes back → the client
renders the miss. First writer wins; both writers evaluate the same
`sealableDates` on the same server clock, so the loser is always inside a
sub-second window. Alternative: `DO UPDATE SET status='completed' WHERE
status='failed'` for the race, arguing the request was validated in time.

➡️ First writer wins, no locks, no `DO UPDATE`. Re-opening a failed row
would have to retract a breach notice already minted in the same sweep —
machinery for milliseconds.

**Owner:** Agreed. The record keeps the score.

---

❓ **Q11 — Goal completion inside the seal transaction; retire
`/complete`.** After the insert, `SUM(progress_value)` over the pact's
`completed` rows; if ≥ `goalTarget`, `UPDATE pacts SET status='completed'
WHERE id=… AND status='active'` (conditional, so two open days sealed from
two devices flip it once). The response carries the pact. The client keeps
its optimistic status flip for instant feedback but reconciles to the
response. `POST /pacts/:id/complete`, `completePactApi` and the completion
half of `pushDurableTransitions` are deleted.

➡️ Yes — the "interim" label on `/complete` was there precisely for this.

**Owner:** Yes.

---

❓ **Q12 — The Sweep endpoint's scope.** `POST /pacts/sweep`, no body,
creator-scoped in the interim: for each **active** pact the caller
**created** — (1) frequency: batch-insert `failed` rows for every closed
required day without a row (`ON CONFLICT DO NOTHING RETURNING` → the new
misses); (2) frequency whose `endDate` is closed: settle to the
**server-computed** verdict, `sealed / required ≥ 0.8` → `completed`, else
`incomplete` (conditional on `status='active'`); (3) goal at target →
`completed` (belt and braces for the seal-tx flip); goal whose `endDate` is
closed and below target → `incomplete` (the case the engine had no endpoint
for). One transaction per call. Response `{ newMisses: ApiCheckIn[],
settled: ApiPact[] }`. Pending/declined/cancelled/completed/incomplete rows
are untouched by the status filter. `POST /pacts/:id/settle` and its
client-supplied verdict are deleted — that trust is now unnecessary.

➡️ As stated. The rules live in `server/lib/ledger.ts` as pure functions
(`closedRequiredDays`, `settlementVerdict`, `goalReached`) with the tests
ported from `engine.test.ts`; the route is a thin transaction around them.

**Owner:** Yes. Whole term, no 60-day cap (Q16).

---

❓ **Q13 — Who triggers the sweep, and the notices.** The client calls
`POST /pacts/sweep` on launch and foreground with the existing
`(today, grace)` stamp dedupe, then `refreshPacts()`, then mints the same
local notices as today from the response — breach from `newMisses` (the
≥3-trailing escalation computed from the refreshed ledger), settlement from
`settled`, goal-completed from the seal response. Why the trigger stays
**creator-scoped** although the server now holds everything: if a keeper's
device could trigger, it would author the creator's misses first and the
creator's own device would later get `newMisses: []` — no breach notice at
all until slice 8 writes server-side rows. Keeping the trigger
creator-scoped leaves the notice semantics exactly as today (and improves
multi-device: one notice per miss, not one per device). Keeper nudges stay
dark until the notifications taxonomy (slice 8).

➡️ As stated. Keeper *visibility* of misses arrives now (Q7); keeper
*notices* arrive with slice 8; keeper-triggered sweeps arrive with the cron,
which sweeps everyone anyway.

**Owner:** Agreed.

---

❓ **Q14 — Optimistic client mechanics.** `checkIn` becomes async: insert
a local row (temp id) → POST → on 2xx swap in the server row (id and status)
and merge the returned pact; on failure remove the local row and surface
`errorMessage(e)` on the pact detail / home row (the `SealButton` un-stamps
because `done` flips back). A module-level `Set<'pactId:date'>` of in-flight
keys (not persisted, like the refresh guards) blocks duplicate POSTs **and**
lets `refreshPacts` keep in-flight local rows when it replaces `checkIns`
wholesale (a refresh that started before the tap must not wipe it). No
refresh after a seal — the response carries everything. If the app dies
mid-flight the persisted optimistic row lingers until the next refresh,
which self-heals (server row appears, or the local one goes).

➡️ Yes — this is the "~30 lines in-idiom" ADR-0008 promised.

**Owner:** Yes.

---

❓ **Q15 — Device zone ≠ stored zone.** The launch PATCH of the timezone is
fire-and-forget; a seal sent before it lands may be judged with the old
zone and get a 409 "closed"/"not open".

➡️ Accept: the client rolls back with the server's message, and the next
launch re-syncs the zone. Document under known limitations; slice 3
(profile) owns timezone write reliability.

**Owner:** Accept.

### Round 3 — the periphery (unblocked by Round 2)

❓ **Q16 — Sweep lookback.** The engine caps miss recording at the last 60
days purely to bound work on-device. Server side: the whole term (≤ 365
days), one batched insert per pact.

➡️ No cap. A miss is a miss.

**Owner:** No cap.

---

❓ **Q17 — Escalation state (pre-deciding a slice-7 question).**
"Trailing consecutive misses ≥ 3" — computed per pass from the ledger, or a
stored counter?

➡️ Computed from the ledger, every time, by whoever mints the notice (the
client now, the server in slice 8). The ledger is the source; a counter is a
second source that can drift.

**Owner:** Computed. No counter column, ever.

---

❓ **Q18 — Keeper UI unlock.** Every block gated by `iAmCreator` /
`iAmKeeper` for the ledger opens for kept pacts: card ring and streak, detail
hero numbers, week strip, history ledger (with `progressValue`). The seal
action and "Break the pact" stay creator-only. Known skew: `currentStreak`
and `lastSevenDays` use the **device's** `todayKey()`, so a keeper in
Auckland reading a creator in Los Angeles sees "today-open" for a day the
creator's zone has not reached — a rendering off-by-one near midnight, not
a data error.

➡️ Unlock all of it; accept the skew and note it.

**Owner:** Unlock everything. The skew is display-only and self-corrects
within hours.

---

❓ **Q19 — The fate of `engine.ts`.** The miss, settlement and completion
rules leave the client (ported to `server/lib/ledger.ts` with their tests).
`engine.ts` shrinks to a pure `noticesFor(...)` that mints the creator's
local notifications from sweep/seal results and the refreshed ledger;
`canBackfill` is deleted; `engine.test.ts` is rewritten around the notice
function and stays in `vitest.config.ts`'s include. CLAUDE.md's "Scheduler
engine" note is rewritten: the server owns the rules, the device knocks.

➡️ Yes.

**Owner:** Yes. Rename `runReconcile` → `runSweep` and `lastReconcileStamp`
→ `lastSweepStamp` so the code speaks the glossary.

---

❓ **Q20 — Copy and docs.** README "Check-ins" (one per day, 00:30 grace, no
backfill), "Accountability engine" (server-side Sweep, device-triggered
until the cron; interim endpoints gone), "Backend status" and "Persistence"
(check-ins server-side, cached locally); CLAUDE.md status paragraph +
scheduler note; `docs/backend-setup.md` "Not wired yet"; the keeper
card/detail comments about terms-only; the create footer may now say the
keeper sees every seal and miss. Profile "Fine print" is already true.

➡️ All of it, in the same PR as the client change.

**Owner:** Yes.

---

❓ **Q21 — Tests.** Route tests over local Postgres (harness prior art):
the seal matrix (every code in Q9), idempotency (`created:false` on repeat;
the existing `failed` row is returned unchanged when the sweep won the day),
goal completion inside the transaction (visible to both parties on the next
list read), keeper reads via `GET /pacts` (kept pact's ledger present,
outsider sees nothing), the sweep (closed days only — never today, never the
grace day; both verdicts; expired goal → incomplete; re-sweep is a no-op;
creator-only scoping — a kept pact accrues nothing; non-active rows
untouched). Pure unit tests: `sealableDates` around 23:59 / 00:00 / 00:29 /
00:30 in UTC+, UTC− and half-hour zones; `closedRequiredDays`;
`settlementVerdict`; the goal sum; the client normalizer with check-ins;
`noticesFor`.

➡️ Yes — route tests assert consistency with the pure helpers, never exact
dates (slice-5 precedent).

**Owner:** Yes.

---

❓ **Q22 — Sub-issue split.** A: server ledger (list + seal + goal
completion + retire `/complete`). B: server Sweep (+ retire `/settle`),
blocked by A (shared seeds and lib). C: client + docs, blocked by A and B.

➡️ Three issues, that order.

**Owner:** Agreed.

### Round 4 — frontier check

❓ **Q23 — `timezone` on sweep-authored rows.** A `failed` row needs a
zone too.

➡️ The creator's stored zone at sweep time — the same zone that decided the
day was closed.

**Owner:** Yes.

---

❓ **Q24 — Two devices, two open days, one goal pact.** Today from one
phone and grace-yesterday from a tablet, both crossing the target.

➡️ Both insert (different dates), both compute the sum, the conditional
status update flips once. Fine as designed.

**Owner:** Fine.

---

❓ **Q25 — Does the client trigger survive the cron?** Idempotent sweeps
make dual triggers harmless. On Hobby the cron is daily with ±59 min
precision, so the device trigger would remain the *fast* path; on Pro an
hourly cron makes it redundant.

➡️ Slice 7's call; slice 6 guarantees safety either way and states it in
the hand-off.

**Owner:** Leave it to slice 7.

---

❓ **Q26 — DST and zones with midnight transitions.** `Intl` handles DST;
zones that historically shift at 00:00 are not special-cased.

➡️ Out of scope; a unit test pins the ordinary DST nights.

**Owner:** Out of scope.

---

❓ **Q27 — Profile success rate.** Unchanged formula (seals vs failed rows,
mine only) — now over server rows, truthful once the sweep has run.

➡️ Unchanged.

**Owner:** Unchanged.

Frontier empty.

---

## Decisions

1. **Clock of record**: the server clock and the user's **stored** IANA
   timezone (device-owned). The seal body carries `date` and
   `progressValue` only; `timezone` is server-filled on every row. No
   anti-cheat; cheating is not in the threat model.
2. **Open and closed days**: `sealableDates(now, timezone)` — today, plus
   yesterday while local time < 00:30 — is the single definition of "open";
   a day is closed afterwards. 30 minutes stays. Open days seal, closed days
   miss, never the reverse.
3. **No backfill, ever.** Today + grace only. `canBackfill` is deleted; the
   README's "7 days" rule is rewritten.
4. **Immutable ledger**: no un-seal, no editing, one row per (pact, user,
   date) for both shapes (a second goal log the same day is refused).
   `check_ins.deleted_at` stays unused and documented (the unique index is
   non-partial; no migration).
5. **Online-only optimistic sealing**: local row → POST → adopt the server
   row, or roll back with an explicit error. No persisted outbox.
6. **The rules move with the data**: miss recording and settlement become
   pure server functions (`server/lib/ledger.ts`) exposed as
   `POST /pacts/sweep`; the creator's device triggers it until the cron.
7. **Keeper reads**: `GET /pacts` gains `checkIns` for every listed pact,
   both roles, `progressValue` included; no new read endpoint.
8. **Migration**: persist v7 discards device-local check-ins (v4/v5/v6
   precedent). Nothing device-local is uploaded.
9. **Seal endpoint** `POST /pacts/:id/check-ins` with the full validation
   matrix of Q9 (creator-only, active-only, open day, in term, due weekday
   for frequency, progress rules per shape). 201 `{ checkIn, pact,
   created: true }`.
10. **Idempotency**: every ledger write is `INSERT … ON CONFLICT DO NOTHING
    RETURNING`; the seal returns the existing row with `created: false`
    whatever its status; the sweep moves on. First writer wins.
11. **The 00:30 race** is settled by the unique index: seal-vs-sweep at the
    boundary yields the existing row; no locks, no `DO UPDATE`.
12. **Goal completion happens in the seal transaction** (sum ≥ target →
    conditional status flip). `POST /pacts/:id/complete` is deleted.
13. **Sweep scope** (interim, creator-scoped): closed-required-day misses
    for the whole term, frequency settlement at ≥ 80 % kept, goal at target
    → completed, expired goal below target → incomplete. One transaction.
    Returns `{ newMisses, settled }`. `POST /pacts/:id/settle` is deleted.
14. **Trigger and notices**: launch + foreground with the existing stamp;
    then refresh; creator-only local notices minted from the results;
    keeper nudges stay dark until slice 8.
15. **In-flight guard**: a non-persisted `Set<'pactId:date'>` dedupes POSTs
    and protects optimistic rows from a concurrent wholesale refresh.
16. **No lookback cap** on the sweep.
17. **Escalation is computed from the ledger** per pass; no counter column.
18. **Keeper UI unlocks** the ring, streak, week strip and history for kept
    pacts; seal and break stay creator-only; cross-zone display skew is
    accepted.
19. **`engine.ts` shrinks** to notice minting; `runReconcile` →
    `runSweep`; tests move with the rules.
20. **Docs and copy** updated in the same change (README, CLAUDE.md,
    backend-setup, keeper comments, create footer).
21. **Tests**: route matrix + sweep semantics over local Postgres; pure
    tests for the date/ledger helpers, the normalizer and the notices.
22. **Three sub-issues**: A ledger → B sweep → C client + docs.
23. Sweep-authored rows carry the creator's stored zone.
24. Device-zone/stored-zone drift before the launch PATCH lands is an
    accepted, self-healing 409.
25. Whether the client trigger survives the cron is slice 7's decision;
    it is safe either way.

---

## Proposed ADRs

Two durable decisions earn ADRs. Integrated as ADR-0012 and ADR-0013 (the
drafts were `docs/adr/draft-6-<slug>.md`; see `## Integrated` for the map).

### ADR-0012 — `docs/adr/0012-server-ledger-open-closed-days.md` (was `draft-6-server-ledger-open-closed-days`)

```markdown
# ADR 0012: The ledger is server-authoritative — open days seal, closed days miss, and a conflict-tolerant insert settles every race

Date: 2026-09-14
Status: accepted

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
```

### ADR-0013 — `docs/adr/0013-server-side-sweep.md` (was `draft-6-server-side-sweep`)

```markdown
# ADR 0013: Accountability rules move server-side with the ledger — the Sweep is server code, device-triggered until the cron

Date: 2026-09-14
Status: accepted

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
```

---

## CONTEXT.md additions

Add a `## Check-ins` section after `## Pact`:

**Check-in**:
One row in a pact's Ledger for one calendar day — either a Seal or a Miss.
Immutable and unique per (pact, user, day); there is no un-seal, no edit and
no backfill. _Avoid_: "log entry", "record" for the stored row.

**Seal**:
A `completed` check-in: the Creator marking a due day done while the day is
still open. On a goal pact a seal carries the progress logged that day.
_Avoid_: "check-off", "tick".

**Miss**:
A `failed` check-in: a required day that closed without a seal, recorded by
the Sweep — never by a person. A miss is final. _Avoid_: "skip" (a rest day
is not a miss).

**Ledger**:
Every seal and miss of a pact, in date order — the complete, immutable
record its Creator and Keeper both read. _Avoid_: "history" for the stored
data (history is the screen).

**Due day**:
A day inside a pact's term on which a seal is owed: any weekday in
`daysOfWeek` for a frequency pact; no day is *owed* on a goal pact, though
any day in term may carry a seal. _Avoid_: "required day" in copy.

**Open day / Closed day**:
A day is open from its local midnight in the Creator's timezone until 00:30
the following morning (the Grace window), and closed after that. Only open
days can be sealed; only closed days can be missed. The server judges with
its own clock and the user's stored timezone. _Avoid_: "deadline" for the
stored rule (the deadline is a consequence of the day closing).

**Grace window**:
The thirty minutes after local midnight during which yesterday is still
open. _Avoid_: "grace period" as a separate allowance — it is part of the
day's openness.

**Sweep**:
The pass that closes the books: records a Miss for every closed due day
without a seal and settles pacts whose term has closed. Server code; until
the cron runs it for everyone, the Creator's device triggers it on launch.
Safe to run any number of times. _Avoid_: "reconcile" (the old engine's
word), "engine".

**Settlement**:
The verdict on a pact whose term has closed: `completed` when at least 80 %
of due days were sealed (frequency) or the target was reached (goal),
`incomplete` otherwise. A goal pact also completes the moment a seal reaches
its target. _Avoid_: "expire" for the verdict.

Existing entries stand; **Keeper** already says "every seal and miss".

---

## PRD draft

**Title:** PRD: server-side check-ins — the Ledger, open and closed days, and the server-side Sweep (slice 6)

PRD from the 2026-09-14 grilling session on slice 6 (see
`docs/grill-outcomes/6-check-ins.md` for the full record). Decisions are
recorded durably in ADR-0012 (the ledger, open/closed days, idempotent
writes) and ADR-0013 (rules server-side, device-triggered until the cron);
domain vocabulary in `CONTEXT.md` (Check-in, Seal, Miss, Ledger, Due
day, Open/Closed day, Grace window, Sweep, Settlement).

### Problem Statement

Sealing — the daily core action — is a device-local act enforced only by the
client. My seals die when I sign out and never reach the friend who
witnesses me; the Keeper's view of my pact is a terms sheet with no ledger.
The README promises a 7-day backfill the app never allowed, and
`canBackfill` sits as dead code embodying the false rule. Goal completion
round-trips through an interim endpoint the server cannot verify, and
end-of-term settlement trusts a verdict the client makes up. Worse, the
moment check-ins become a server cache, the local scheduler's recorded
misses would be wiped on every refresh: breach notices would re-fire daily,
the profile would read a 100 % success rate, and no ledger anywhere would
show a miss.

### Solution

The Ledger moves to the server as the account's source of truth, and the
rules that read it move with it. A seal is an optimistic local stamp backed
by one idempotent server write; the server judges whether the day is open
with its own clock and the user's stored timezone. Open days seal, closed
days miss, never the reverse; there is no backfill and no un-seal. Goal
completion happens inside the seal's transaction. A server-side Sweep
records misses for closed due days and settles expired pacts, triggered by
the creator's device until the cron takes over. Keepers see the whole
ledger — every seal, every miss, every logged value — on every kept pact.
The two interim transition endpoints retire.

### User Stories

1. As a creator, I want my seals stored on the server, so that signing out or switching devices never erases my record.
2. As a creator, I want the seal to stamp instantly and stay stamped when the server confirms it, so that the daily action feels immediate and true.
3. As a creator offline, I want a failed seal to un-stamp and tell me plainly that it is not on the record, so that I never believe in a seal that did not land.
4. As a creator, I want a retried or double-tapped seal to be harmless, so that a flaky connection cannot double-count or error me out.
5. As a creator, I want to seal yesterday until 00:30, so that a late night does not break a streak.
6. As a creator, I want a closed day to be closed — no backfill — so that my record means what it says.
7. As a creator, I want a seal on a rest day, outside the term, or on a pact that is not active to be refused, so that the ledger only ever holds due-day seals.
8. As a goal-pact creator, I want reaching my target to complete the pact in the same write as the seal, so that the completion cannot un-happen on refresh.
9. As a goal-pact creator, I want one logged value per day, immutable, so that a mis-tap is a fact and not a tally to fiddle with.
10. As a keeper, I want to see every seal and miss on a kept pact — the ring, the streak, the week strip, the ledger, the logged values — so that I can actually witness.
11. As a keeper, I want the seal button to stay the creator's, so that I can never seal on someone else's behalf.
12. As a creator, I want missed due days recorded as misses by the server, so that the keeper's view and my own are the same record.
13. As a creator, I want my breach and settlement notices to keep working as today, so that the move server-side costs me nothing I had.
14. As a frequency-pact creator, I want my expired pact settled by the server from the actual ledger (≥ 80 % kept), so that no verdict is ever invented by a client.
15. As a goal-pact creator whose term ended below target, I want the pact settled incomplete, so that it does not hang active forever.
16. As a user, I want the "day closed" judgement to come from the server with my stored timezone, so that a device clock cannot move a deadline.
17. As a user with pre-existing device-local check-ins, I want the upgrade to start the server ledger clean rather than upload unverifiable rows, so that no history is fabricated for my keeper.
18. As an offline user, I want my ledger readable from the local cache, so that a subway ride does not blank my streaks (writes stay online-only).
19. As a user of two devices, I want the same ledger on both after a refresh, so that my record follows my account.
20. As a reader of the docs, I want README and CLAUDE.md to state the real rules (one seal per day, 00:30 grace, no backfill, server-side sweep), so that the spec and the code agree.

### Implementation Decisions

**Schema / migration.** None. `check_ins` (unique `(pact_id, user_id,
date)`, immutable, `timezone` per row) is used as designed. `deleted_at` on
check-ins stays unused and gets a comment: the unique index is non-partial,
so an un-seal would need its own ADR and a partial index.

**Clock of record (ADR-0012).** Server
clock + the user's stored IANA timezone. New pure helpers in
`server/lib/dates.ts`: `localClock(timezone, now) → { dateKey,
minutesSinceMidnight }`, `sealableDates(timezone, now) → [today] | [today,
yesterday]` (yesterday while `minutesSinceMidnight < 30`), `weekdayOfKey`
(UTC-walked like `addDaysToKey`). A day is open while in `sealableDates`;
closed when not and `< today`.

**Seal — `POST /pacts/:id/check-ins`.** Body `{ date, progressValue? }`.
Guards in order: 401; 404 unknown/soft-deleted; 403 unless
`creatorUserId === me.id`; 409 unless `status === 'active'`; 400 malformed
`date` (`YYYY-MM-DD`, real calendar day) or bad `progressValue` (goal:
finite number > 0 required; frequency: must be absent); 409 date not open
("That day has closed — seals land by 00:30 the next morning." / "That day
hasn't started yet."); 409 outside `[startDate, endDate]`; 409 not a due
weekday (frequency only). Then, in one transaction: `INSERT … ON CONFLICT
(pact_id, user_id, date) DO NOTHING RETURNING` with `timezone =
me.timezone ?? 'UTC'`; zero rows → select the existing row → respond 200
`{ checkIn, pact, created: false }` (the existing row is returned unchanged
whatever its status); otherwise, for goal pacts, `SUM(progress_value)` over
completed rows and, if ≥ `goalTarget`, `UPDATE pacts SET status =
'completed' WHERE id = … AND status = 'active'`; respond 201 `{ checkIn,
pact, created: true }`. Wire `ApiCheckIn = { id, pactId, userId, date,
status, progressValue: number | null }` (kept in lockstep with
`src/lib/pacts.ts`).

**List.** `GET /pacts` gains `checkIns: ApiCheckIn[]` — every non-deleted
row of every returned pact, both roles, ordered by date. No single-pact
read; no pagination.

**Sweep — `POST /pacts/sweep` (ADR-0013).** No body.
For each `active` pact where `creatorUserId === me.id`, in one transaction:
(1) frequency: `closedRequiredDays(pact, now, tz)` = due weekdays in
`[startDate, endDate]` that are closed; batch-insert `failed` rows for those
without a row (`ON CONFLICT DO NOTHING RETURNING`, `timezone = tz`) — the
returned rows are `newMisses`; (2) frequency with a closed `endDate`:
`settlementVerdict` = `completedCount / requiredCount ≥ 0.8` → `completed`,
else `incomplete`, applied `WHERE status = 'active'`; (3) goal: at target →
`completed`; closed `endDate` below target → `incomplete`. Respond 200
`{ newMisses: ApiCheckIn[], settled: ApiPact[] }`. Pure rules live in
`server/lib/ledger.ts` (`closedRequiredDays`, `settlementVerdict`,
`goalReached`, `requiredDayCount`), unit-tested with the cases ported from
`src/lib/engine.test.ts`. Delete `POST /pacts/:id/complete` and
`POST /pacts/:id/settle` with their tests.

**Client sync (ADR-0008 idiom).** `src/lib/pacts.ts`: `ApiCheckIn`,
`apiCheckInToCheckIn` (null → undefined), `normalizePacts` returns
`checkIns` too. `src/lib/api.ts`: `sealPactApi(token, pactId, { date,
progressValue })`, `sweepPactsApi(token)`; remove `completePactApi` /
`settlePactApi`. `use-store.ts`: `checkIn(pactId, { date, progressValue })`
becomes `Promise<void>` — validates locally as today (open day, no existing
row, creator, active), inserts an optimistic `CheckIn` with a temp id and,
for goals at target, flips the local status; registers `pactId:date` in a
module-level in-flight `Set`; awaits the POST; on success replaces the temp
row by `checkIn` and the pact by `pact`; on failure removes the temp row,
restores the status, and rethrows (screens show `errorMessage(e)`);
`finally` clears the key. `refreshPacts` replaces `pacts` and `checkIns`
wholesale **except** local rows whose key is in flight. No refresh after a
seal. `runReconcile` → `runSweep`: stamp-deduped as today; calls the sweep
(best-effort — a failure is swallowed like a failed refresh), then
`refreshPacts()`, then mints local notices via `engine.ts`'s new pure
`noticesFor({ newMisses, settled, completed }, pacts, checkIns, usernames)`
(breach with ≥ 3-trailing escalation computed from the refreshed ledger;
settlement; goal-completed, deduped against an existing `pact_completed`
note as today). `pushDurableTransitions` is deleted. `cancelPact` is
unchanged. Persist `version: 7`, migrate → bare state (v4/v5/v6 precedent).
`canBackfill` is deleted; the engine's miss/settlement/completion code is
deleted; `engine.test.ts` is rewritten around `noticesFor`.

**Screens.** `pact-card.tsx`, `pact/[id].tsx`: the ledger-derived blocks
(ring, streak, hero numbers, week strip, history sheet) render for kept
pacts too; the seal row, goal sheet and "Break the pact" stay creator-only;
the seal `onSeal` handlers await `checkIn` and surface errors (detail: a
`Small` in `colors.failed` under the today card; home `TodayRow`: the same
transient banner idiom the Pacts screen uses). Remove the "terms-only"
comments and the `iAmKeeper ? 0 : …` guards. Copy: create footer → "Your
keeper sees this pact — every seal and miss — from the moment it's
sealed."; today card's "Closes at midnight + 30 min grace." stays.
`profile.tsx` is unchanged (its formula now reads server rows).

**Docs.** README "Check-ins" (one seal per pact per day, 00:30 grace, no
backfill, server-side), "Accountability engine" → "Sweep" (server-side
rules, device-triggered until the cron, no interim endpoints), "Backend
status", "Persistence"; CLAUDE.md "What this is" + "Scheduler engine" note;
`docs/backend-setup.md` "Not wired yet"; `src/lib/engine.ts` header.

**Notifications: none.** No server rows; the local creator notices continue
unchanged; keeper nudges stay dark until slice 8's taxonomy.

### Testing Decisions

A good test invokes the route, asserts status and shape, then asserts a
subsequent list read reflects the write. Route tests assert consistency with
the pure helpers, never exact dates.

- **Route tests over local Postgres** (`server/routes/check-ins.test.ts`
  or an extension of `pacts.test.ts`; harness `trackPact` cleanup cascades
  to check-ins via the FK): the full seal matrix (every status code above);
  idempotency — a repeat seal answers 200 `created:false` with the same
  row, and a seeded `failed` row for the date is returned unchanged (the
  sweep-won-the-day case); goal completion inside the transaction, visible
  to creator and keeper on the next list read, with a below-target seal
  leaving the pact active; `GET /pacts` carries the kept pact's ledger with
  `progressValue`, and an outsider sees nothing; the sweep — records misses
  for closed due days only (never today, never the grace day: seed the
  pact's dates from `sealableDates(tz)` and a user in a zone where it is
  currently 00:10 is not needed — use the pure helper's output as the
  oracle), skips rest days, both settlement verdicts, expired goal →
  incomplete, goal at target → completed, a second sweep returns nothing
  new and changes nothing, a kept pact accrues nothing, pending /
  cancelled / completed rows untouched, 401 anonymous.
- **Pure unit tests**: `sealableDates` at 23:59, 00:00, 00:29, 00:30 in
  UTC, `Pacific/Auckland`, `America/Los_Angeles`, `Asia/Kolkata` (+05:30),
  a DST night; `weekdayOfKey`; `closedRequiredDays`; `settlementVerdict`
  (both sides of 80 %, zero required days); `goalReached`; the client
  normalizer with check-ins; `noticesFor` (breach copy, escalation at 3,
  settlement verdicts, completed dedupe, no notices for kept pacts).
- **Manual two-account verification** on the real stack per CLAUDE.md:
  seal on account A (frequency and goal), refresh account B's Keeping
  detail and see the ledger; double-tap and offline-tap behaviour;
  relaunch A after a missed day and see the miss on both accounts.

### Out of Scope

- **Server cron** (slice 7): the `CRON_SECRET` route running the sweep for
  all users; retiring or keeping the client trigger; keeper-scoped sweeps.
- **Notifications** (slice 8): server rows for misses, settlements and
  completions; keeper nudges; the proposal/void taxonomy. **Push** (slice
  9).
- Un-seal, editing, backfill, a partial index or dropping `deleted_at`;
  check-in pagination or a per-pact read; anti-cheat; timezone-change
  handling mid-pact (slice 3 owns timezone write reliability).

### Further Notes

- Accepted, not gaps: cross-zone display skew on a keeper's device; a 409
  on a seal sent before the launch timezone PATCH lands; the keeper's ledger
  lagging until the creator's device sweeps (ended by the cron).
- Use the CONTEXT.md vocabulary: Seal, Miss, Ledger, Due day, Open/Closed
  day, Grace window, Sweep, Settlement.

### Suggested sub-issue split

1. **Server ledger: list + seal + goal completion, retire `/complete`** —
   `sealableDates`/`localClock`/`weekdayOfKey` + tests; `GET /pacts`
   check-ins; `POST /pacts/:id/check-ins` with the matrix, the idempotent
   insert and the in-transaction completion; delete `/complete`; route +
   unit tests. Blocked by: none.
2. **Server Sweep, retire `/settle`** — `server/lib/ledger.ts` + ported
   tests; `POST /pacts/sweep`; delete `/settle`; route tests. Blocked by 1.
3. **Client: optimistic sealing, ledger sync, sweep trigger, keeper
   unlock, v7, docs** — normalizer, api functions, store actions, in-flight
   guard, `noticesFor`, screens, copy, README/CLAUDE.md/backend-setup,
   delete `canBackfill`. Blocked by 1 and 2.

---

## Outcome paragraph

**Outcome:** grilled to twenty-five decisions; ADR-0012 (the server ledger,
open/closed days, idempotent writes) and ADR-0013 (the server-side Sweep)
record the durable ones, CONTEXT.md gains the Ledger vocabulary (Check-in,
Seal, Miss, Ledger, Due day, Open/Closed day, Grace window, Sweep,
Settlement), and the PRD draft carries the implementation spec. The clock
of record is the server's, with the user's stored timezone; the client
sends only the day it is sealing. `sealableDates` — today, plus yesterday
until 00:30 local — is the one definition of an open day: open days seal,
closed days miss, never the reverse; the README's 7-day backfill is
withdrawn and `canBackfill` deleted; the ledger is immutable, one row per
pact per day for both shapes. Every ledger write is a conflict-tolerant
insert — first writer wins — which settles double taps, retries, two
devices and the seal-versus-sweep race at 00:30 (the seal adopts the
existing row, even a `failed` one). Sealing is online-only and optimistic
with an honest rollback; no outbox. The forcing fact — a server-replaced
cache wipes locally recorded misses — moved the miss and settlement rules
server-side now: `POST /pacts/sweep`, unit-tested, creator-triggered on
launch until the cron sweeps everyone; goal completion happens in the seal
transaction; the interim `/complete` and `/settle` retire. `GET /pacts`
carries the whole ledger, so keepers see every seal and miss. Persist v7
discards device-local history. Feeds slice 7: the deadline function, the
insert idiom, an idempotent sweep, escalation computed never stored. Feeds
slice 8: the local notice minting is the last thing `engine.ts` does.

---

## Hand-offs

**Slice 7 — server cron (inherits the most; stated crisply):**

- **The grace window** is `sealableDates(timezone, now)` in
  `server/lib/dates.ts`: `[today]`, or `[today, yesterday]` while local
  minutes-since-midnight < 30. A day is **closed** iff it is not in that
  set and is `< today`. The cron never schedules "00:30 local"; it runs on
  whatever cadence the plan allows and evaluates closedness at run time
  with each creator's stored zone — correct on Hobby (daily, ±59 min) and
  Pro (per-minute) alike.
- **The 00:30 race** is settled: all ledger writes are `INSERT … ON
  CONFLICT (pact_id, user_id, date) DO NOTHING RETURNING`. First writer
  wins. A seal that loses to a sweep-authored `failed` row returns that row
  to the client (`created: false`); a sweep that loses to a seal records
  nothing for that day. No locks, no `DO UPDATE`, ever.
- **Backfill: none.** Failed rows are final; no later seal can flip them.
  The sweep has no lookback cap — it covers the whole term.
- **Idempotency**: `POST /pacts/sweep` is reconciliation-based and safe to
  run any number of times, which is exactly what Vercel's documented
  best-effort delivery (duplicate invocations, missed runs, no retries,
  possible overlap) requires. The cron route (`CRON_SECRET` arrives as
  `Authorization: Bearer …`) is the same per-user function looped over
  every user with active pacts — no per-user "is it 00:30 there?"
  selection is needed. Settlement is a conditional update on
  `status = 'active'`. Escalation is computed from the ledger per pass;
  there is no counter column and there must not be one.
- **The interim `/complete` endpoint is gone** (completion is inside the
  seal transaction), and so is `/settle` (absorbed by the sweep with a
  server-computed verdict). Slice 7 retires nothing but the *client
  trigger* — and only if it wants to: dual triggers are harmless. On
  Hobby the device trigger stays the fast path; on Pro an hourly cron
  makes it redundant.
- **Keeper-scoped sweeps** (recording a creator's misses when only the
  keeper opens the app) are deferred to the cron, which sweeps everyone.
- Vercel facts verified 2026-09-14: Hobby once/day ±59 min; Pro
  per-minute; expressions in UTC; cron GET with UA `vercel-cron/1.0` and
  `x-vercel-cron-schedule`; function duration limits are the plan's
  function limits (check `maxDuration` for the chosen plan).

**Slice 8 — notifications:**

- `engine.ts` is now only `noticesFor(...)`: the creator's local breach /
  settlement / goal-completed notes minted from sweep and seal results.
  Server-written rows replace it; the sweep is the natural author for
  breach and settlement rows (creator and, newly, keeper), the seal
  transaction for `pact_completed`.
- Keeper nudges remained dark for a *notice* reason, not a data reason:
  once rows are server-written, the sweep can be keeper-scoped and the
  creator still gets their row.

**Slice 3 — profile:** the stored timezone now decides deadlines; the
fire-and-forget launch PATCH deserves the reliability that slice asks about.

**Slice 4 — friends:** no pagination decision changed; `GET /pacts`
payload growth is the first place it would show.

**Slice 9 — push:** the sweep's `newMisses` is the natural breach trigger.

## Integrated

Integrated 2026-09-14.

- ADRs: ADR-0012 (`docs/adr/0012-server-ledger-open-closed-days.md`),
  ADR-0013 (`docs/adr/0013-server-side-sweep.md`). No earlier ADR is
  amended.
- CONTEXT.md: new `## Check-ins` section after `## Pact` — Check-in, Seal,
  Miss, Ledger, Due day, Open day / Closed day, Grace window, Sweep,
  Settlement. Existing entries unchanged (Keeper already says "every seal
  and miss").
- GitHub issues (all `ready-for-agent`): PRD #18; sub-issues #19 (server
  ledger: list + seal + in-transaction goal completion, retire
  `/complete`), #20 (server Sweep, retire `/settle` — blocked by #19),
  #21 (client: optimistic sealing, ledger sync, sweep trigger, keeper
  unlock, persist v7, README/CLAUDE.md docs — blocked by #19 and #20).
  The README's 7-day backfill rule and the interim `/complete` +
  `/settle` endpoints are retired by those issues, not by this
  integration — README and code are untouched here.
- `docs/grill-prompts.md` slice 6 marked ✅ COMPLETED 2026-09-14.

### ADR slug → number map (for slice 7's integrator)

| Draft slug (as referenced by the slice 7 grill) | ADR |
| --- | --- |
| `draft-6-server-ledger-open-closed-days` | ADR-0012 — `docs/adr/0012-server-ledger-open-closed-days.md` |
| `draft-6-server-side-sweep` | ADR-0013 — `docs/adr/0013-server-side-sweep.md` |

Next free ADR number after this integration: 0014.
