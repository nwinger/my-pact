# Grill outcome — slice 8: Notifications & inbox — real rows, real timestamps

Self-answered grilling (per `AGENT-BRIEF.md`) of prompt 8 in
`docs/grill-prompts.md`. Grounded in: the prompt's file list, `CLAUDE.md`,
`CONTEXT.md` (as integrated through slices 2 and 7 — Friendship, Pact, Account
and Check-ins sections, Sweep amended and Cron added), `README.md`, ADR-0001…0022 (0021/0022 are slice 7's,
integrated while this grill ran), `docs/backend-setup.md`, the slice 5/10
outcome paragraphs, the
binding outcome files `4-friends-edges.md` (ADR-0011, issues #14–#17),
`6-check-ins.md` (ADR-0012/0013, issues #18–#21) and `7-server-cron.md`
(ADR-0021/0022, PRD #32, sub-issues #33–#34), the slice-1
ADRs (0014–0017, issues #22–#25) and the slice-2 hand-offs, PRD #10 for
style, and the code as of `402d00f` (`server/db/schema.ts`,
`server/routes/{friends,pacts,users}.ts` + tests, `server/lib/{severance,
dates}.ts`, `server/test/harness.ts`, `drizzle/*.sql`, `src/store/{types,
use-store,use-auth}.ts`, `src/lib/{engine,api,pacts,friends,dates,streaks,
reminders}.ts`, `src/app/{inbox,_layout,settings,create}.tsx`,
`src/app/pact/[id].tsx`, `src/screens/{home,pacts,friends,profile}.tsx`,
`src/components/{fab-tab-bar,pact-card}.tsx`, `vitest.config.ts`).

Slices 4, 6 and 7 are grilled but not implemented (`server/lib/ledger.ts`,
`server/lib/sweep.ts`, `server/routes/cron.ts`, `notices.ts` exist only as
specs in #15–#21 and #33–#34). Every decision below assumes
those land first and attaches rows to the seams they define.

Grounding facts the rounds lean on (all verified):

- **Schema.** `notifications` exists and is route-less: `user_id` (FK
  cascade), `type` (`notification_type` enum: `daily_reminder`,
  `friend_request`, `friend_accepted`, `pact_breach`, `pact_completed`),
  `title` and `body` both `NOT NULL`, `sent_at timestamptz default now()`,
  `read_at timestamptz` nullable, `pact_id uuid` FK → pacts **on delete set
  null**, `friend_id text` FK → user **on delete set null**, `deleted_at`,
  one index `(user_id, read_at)`. Nothing in the schema stores an
  "actor" or a "count"; copy is the row.
- **Client.** `AppNotification.sentAt` is a display string (`'Just now'`,
  `'While you were away'`); `markRead` writes the literal `'read'` into
  `readAt`; `useUnreadCount` counts local rows without `readAt`; the inbox
  deep-links by `pactId` (→ `/pact/:id`) else `friendId` (→ Friends tab +
  `router.back()`); `src/app/pact/[id].tsx` already renders a "Pact not
  found — This pact is no longer on the books" state for ids absent from
  the cache. Four sites fabricate rows: `checkIn`'s optimistic
  `pact_completed`, `cancelPact`'s "Pact broken — You voided…" self-note,
  `runReconcile` → `engine.reconcile` (breach, settlement), and
  `pushDurableTransitions`. After #21 and slice 7 those collapse into
  `src/lib/notices.ts` (`noticesFor`, `ledgerDelta`), which slice 7's
  hand-off says is deleted when `GET /notifications` lands. Inbox rows
  animate in with `FadeInDown.delay(160 + index * 80)` — unbounded by row
  count.
- **Binding taxonomy so far.** ADR-0011: exactly `friend_request` (send →
  Addressee, `friendId` = requester) and `friend_accepted` (accept →
  Requester, `friendId` = addressee); nothing for decline, withdraw,
  remove, block, unblock; accept/decline marks the `friend_request` row
  read; bell = unread rows only, tab badges = awaiting my answer; cadence
  = launch / foreground / tab focus / post-mutation, **no polling**; the
  row-shape question (stored title/body vs. type + refs) is this slice's.
  Slice 7's hand-off: the writer of a change writes its row in the same
  transaction — `sweepCreator` for misses (creator **and keeper**; one
  row per pact per run with the count of newly recorded misses;
  escalation = trailing consecutive misses computed in the transaction,
  ≥ 3 → urgent) and settlements (both parties), the seal route for goal
  completion (both parties); nothing for cancels, voids, proposals or
  pending rows — "those are user actions in slice 8's taxonomy". ADR-0006
  (binding): "naming a keeper **notifies**, it does not ask"; voiding a
  mutual pact is "irreversible, **partner notified**". ADR-0016: account
  deletion hard-deletes the user's own notification rows; the user row is
  anonymized, never deleted, so `friend_id` never actually nulls in
  product flows; pacts are soft-deleted, so `pact_id` never nulls either.
- **Postgres** (docs, `ALTER TYPE`): enum values can be added (`ADD VALUE`,
  the 0002 precedent) but **never removed** — there is no `DROP VALUE`;
  a value added inside a transaction is unusable until commit (a
  migration that only adds values is unaffected).
- **Hermes** (`doc/IntlAPIs.md`): `Intl.DateTimeFormat`, `Date.prototype.
  toLocaleDateString` / `toLocaleTimeString` are supported on iOS and
  Android; **`Intl.RelativeTimeFormat` is not listed at all** — a relative
  formatter must be hand-rolled (the app's `formatShort` already relies on
  `toLocaleDateString('en-US', …)`, which is proven on device).
- **expo-notifications** (SDK docs): `setBadgeCountAsync(n)` /
  `getBadgeCountAsync()` exist; iOS needs badge permission first; Android
  launcher support varies; `reminders.ts`'s handler sets
  `shouldSetBadge: false`. App-icon badges are slice 9's surface, not the
  bell's.
- **Repo.** Migrations `0000`–`0002` exist; `0003` is claimed by #15
  (`blocked_by_id`); slice 1's #23 adds limiter tables — this slice's
  migration takes whatever number is free when it lands. Tests: 107 across
  7 files. No production data exists (ADR-0004).

---

## Rounds

### Round 1 — the root of the tree

❓ **Q1 — Who writes a row, and where.** Every inbox row today is minted on
the device; after #21 + slice 7 the minter is `notices.ts` (breach and
settlement from the refresh's ledger delta, goal completion from the seal
response) plus `cancelPact`'s self-note. Options: (a) the **server** writes
every row, inside the transaction of the change it announces (slice 7's
hand-off: `sweepCreator`, the seal route; here extended to the friend and
pact routes); the client becomes a read cache — `notices.ts`, the
`cancelPact` note and `checkIn`'s optimistic note are deleted; (b) hybrid —
server rows for events the device cannot observe (friend/proposal events,
keeper nudges), local minting kept for the creator's own events; (c) keep
minting locally, add server rows only where push needs them.

➡️ (a). The ledger already made the argument (ADR-0013: "the rules live
exactly once, server-side"): an event about the record should be written by
the thing that changed the record, in the same commit, so a duplicate cron
run, a retried seal or a second device can never write it twice and a
partner's device sees the same row the creator does. (b) keeps two authors
and two copies of the copy; (c) is (b) with a worse reason.

**Owner:** (a). The device knocks, refreshes, reads. Nothing on the client
composes a notification ever again — the local `notifications` array is a
server-replaced cache like `pacts`.

---

❓ **Q2 — The row shape: stored title/body, or type + refs.** ADR-0011 left
this open. Facts: the schema already has `title` and `body` `NOT NULL` *and*
`pact_id` / `friend_id`; the client cache may lack the referenced pact (a
declined or withdrawn proposal never travels in `GET /pacts`; a deleted
account's pacts are soft-deleted; a kept pact leaves the cache when its
creator deletes their account), so a type-plus-refs row could be
unrenderable exactly when it matters; the push slice needs server-composed
strings for its payload regardless. Options: (a) the server composes the
copy at write time and stores it — `title`/`body` are the row, refs are for
deep links only; (b) type + refs, the client composes from its caches;
(c) both — store the copy *and* let the client re-derive it.

➡️ (a). One copy module, server-side, unit-tested, feeding rows and (later)
pushes alike. The cost — names frozen at write time (a renamed friend stays
"anna" in old rows; a deleted account's old username survives in *other
users'* rows, like their pacts survive in the creator's Archive under
ADR-0016) — is the same cost every chat log accepts, and it is honest: that
is what the row said when it was written.

**Owner:** (a). Copy is composed once, on the server, at the moment of the
event. The client never composes and never re-derives.

---

❓ **Q3 — The taxonomy: which events earn a row, and to whom.** The binding
inputs fix the friend events (ADR-0011: two), the accountability events
(slice 7: miss → creator + keeper, settlement → both, goal completion →
both) and leave proposals/voids to this slice. Two binding sentences
decide those: ADR-0006 "naming a keeper *notifies*, it does not ask" and
"voiding … partner notified". Proposal: the full event list —

| event | type | recipient | written by |
| --- | --- | --- | --- |
| friend request sent | `friend_request` (exists) | Addressee | `POST /friends/requests` |
| friend request accepted | `friend_accepted` (exists) | Requester | `POST /friends/:id/accept` |
| solo pact created naming a keeper | `keeper_named` (**new**) | Keeper | `POST /pacts` (solo) |
| mutual pact proposed | `pact_proposed` (**new**) | Partner | `POST /pacts` (mutual) |
| proposal accepted | `pact_accepted` (**new**) | Proposer | `POST /pacts/:id/accept` |
| active pact broken by its creator | `pact_voided` (**new**) | the Keeper — for a mutual twin that is the Partner, whose own twin the cascade voided (or, if it had completed, stands) | `POST /pacts/:id/cancel` (active branch) |
| misses recorded | `pact_breach` (exists) | Creator **and** Keeper | `sweepCreator` |
| term settled `completed` / goal reached | `pact_completed` (exists) | Creator and Keeper | `sweepCreator` / seal route |
| term settled `incomplete` | `pact_breach` (exists; the engine's precedent) | Creator and Keeper | `sweepCreator` |

Nothing for: friend decline, withdraw, remove, block, unblock (ADR-0011);
proposal decline and withdraw (ADR-0006: a proposal that never binds leaves
no visible record — and slice 4's rule that a refusal is never announced);
block-driven severance and account-deletion severance (ADR-0007/0009/0016:
the other side observes a removal, nothing more); daily reminders (Q7).
Sub-question: does incomplete settlement deserve its own type
(`pact_incomplete`) instead of reusing `pact_breach`?

➡️ The table as stated, and reuse `pact_breach` for an incomplete settlement:
the engine has used it for "a pact ran out of days" since the beginning, the
verdict *is* a breach of the contract's 80 % term, and the icon/tint it
selects (flame on `failedSoft`) is the right one. The enum grows **once**,
by four values (`keeper_named`, `pact_proposed`, `pact_accepted`,
`pact_voided`), appended (drizzle-kit → `ALTER TYPE … ADD VALUE`, the 0002
precedent). Slice 9 needs no new type — a push mirrors a row.

**Owner:** Agreed on every line. `keeper_named` is the one the prompt did
not list and ADR-0006 already promised; it is also what makes the create
footer's "your keeper is told" true (Q20). The enum grows once.

---

❓ **Q4 — Self-notifications.** `cancelPact` mints "Pact broken — You voided
“X”" to the *actor*. A goal reaching its target mints "Goal reached" to the
creator who just sealed. Should an actor receive a row for their own act?
Proposal — one principle: **user actions notify the counterpart; record
events notify both parties.** Sending, accepting, naming, proposing, voiding
are acts — the other person hears about them; the actor has the screen they
just used and the Archive as the receipt. A miss, a settlement and a goal
completion are things the *record* did (a day closed, a term closed, a sum
crossed a target) — both parties to the contract hear about them, the
creator included even when their own seal caused the crossing.

➡️ Adopt the principle; delete the "You voided" self-note (the Archive
holds the cancelled contract), keep the creator's `pact_completed`.

**Owner:** Yes. A receipt for your own tap is noise; the ledger crossing a
line is news.

---

❓ **Q5 — Is the inbox a log or a queue?** The prompt's "dangling links"
question is really this one. A `pact_proposed` row outlives the proposal
(withdrawn → soft-deleted → absent from the cache); a `friend_request` row
outlives a withdrawn or blocked request. Options: (a) **log**: rows are
immutable events; `readAt` is the only mutable state; nothing is ever
retracted; a tap on a row whose target is gone lands on the existing "no
longer on the books" screen (or the Friends/Pacts tab where nothing awaits);
the *to-do* state lives where ADR-0011 put it — the tab badges and the
Knocking / Proposed-to-you sections; (b) **queue**: retract (soft-delete via
`deleted_at`) request rows when the ask stops being answerable — withdraw,
block-driven decline, deletion — so the inbox never advertises a dead ask;
(c) the client greys out rows whose `pactId` is absent from its cache.

➡️ (a). Retraction means touching the withdraw path, the block severance,
the deletion severance and the cancel-pending branch to keep one list
tidy — and a block that retracts a row *signals* (ADR-0009 forbids that).
(c) misreads a cache miss as a fact (the cache is empty after a wipe or on a
new device). The log model needs zero new statements and one sentence of
existing copy. `notifications.deleted_at` therefore stays **unused**,
documented like `check_ins.deleted_at` (ADR-0012).

**Owner:** (a). The inbox says what happened; the badges say what awaits.
No retraction, ever — and the "Pact not found" screen already says the
honest thing.

---

❓ **Q6 — Timestamps and the type migration.** `sentAt`/`readAt` become ISO
instants on the wire (drizzle's `timestamptz` serializes to ISO through
`c.json`, as `createdAt` already does on friend items); the client renders
relatively at render time. Facts: Hermes has no `Intl.RelativeTimeFormat`;
`'Just now'` / `'While you were away'` carry no instant to migrate. Options
for the persisted rows minted since the v6/v7 wipes: (a) persist v8,
discard (the v4/v5/v6/v7 precedent); (b) migrate by stamping "now" onto
display-string rows; (c) keep both shapes and branch at render.

➡️ (a), and a hand-rolled pure `formatSentAt(iso, now)` in `src/lib/dates.ts`
("Just now" < 60 s, "12 min ago" < 60 min, "Today · 09:12", "Yesterday ·
21:04", else `formatShort` with the year appended when it is not the current
one) — `Date` getters only, unit-tested with fixed instants, no `Intl`
beyond what `formatShort` already uses.

**Owner:** (a) — wipe. Nothing device-minted is a record; the server holds
the record from the writers' deploy onward. Bump the persist version once
more (v8 after #21's v7).

---

❓ **Q7 — Should the daily reminder write an inbox row?** The enum has
`daily_reminder`; the local reminder writes none; no seed exists any more.

➡️ No. A reminder is a nudge to act, not an event about the record; a row
every morning would bury real events and make the bell lie ("1 unread" at
08:00 daily). The value stays in the enum — Postgres cannot drop an enum
value without recreating the type — unused and documented in
`schema.ts`. Slice 9 may still *push* a reminder; it must not *store* one.

**Owner:** No row. Documented, not dropped.

---

❓ **Q8 — Sequencing.** Rows attach to seams other slices define: `POST
/friends/:id/unblock` and the blocked partition (#15), the seal route and
`GET /pacts` check-ins (#19), `sweepCreator` (#20 + #33), `notices.ts`
(#21 + #34), account deletion's hard-delete of a user's rows (#25).

➡️ Server side lands after #15, #19, #20 and #33; client side after
#21 and #34. #23/#25 are independent (deletion already hard-deletes
whatever rows exist). Slice 9 depends on this slice entirely.

**Owner:** Agreed. Three sub-issues (Q22), in that order.

### Round 2 — contracts (unblocked by Round 1)

❓ **Q9 — The endpoints.** `GET /notifications` → 200 `{ notifications:
ApiNotification[] }`, the caller's rows newest first, **the newest 100**
(`ORDER BY sent_at DESC, id DESC LIMIT 100`), no cursor, no pagination;
`ApiNotification = { id, type, title, body, sentAt: ISO, readAt: ISO |
null, pactId: string | null, friendId: string | null }`. `POST
/notifications/:id/read` → 200 `{ ok: true }`; 404 when the row is not the
caller's or does not exist (one predicate: `id = ? AND user_id = me`);
idempotent (`SET read_at = now() WHERE read_at IS NULL`). `POST
/notifications/read-all` → 200 `{ ok: true }`, every unread row of the
caller, not just the window. No delete, no dismiss, no single-row GET, no
sidecar profiles (title/body are self-contained; deep links route by type).
401 anonymous on all three.

➡️ As stated. The ADR-0011 badge contract ("unread rows only") and the
ADR-0008 idiom (one refresh action, wholesale replacement) shape it.

**Owner:** Yes. Three routes, one file, `server/routes/notifications.ts`.

---

❓ **Q10 — Retention.** "Infinite inbox or a 30-day window?" Facts: rows per
user per day are bounded — at most one breach row per active pact per
sweep, rare settlements, rare friend/proposal events — call it hundreds per
year per user; a 100-row read bounds the payload regardless of the table.
Options: (a) no purge; the read window is the retention the user sees;
(b) a 90-day hard-delete riding the cron family (slice 1 already assigned a
session purge there); (c) a 30-day window on the read.

➡️ (a). A purge is hygiene for a problem the table does not have; if it ever
does, it is one `DELETE … WHERE sent_at < now() - interval '90 days'` in
the cron family, and the read window makes it invisible when it arrives.
(c) hides last month's settlement from a user who was away.

**Owner:** (a) — no purge, bounded read. Recorded so it stops being asked.

---

❓ **Q11 — Unread semantics.** Where does the bell's number come from? (a)
client-derived from the cached window (`useUnreadCount` unchanged — it
already counts cached rows without `readAt`); the inbox kicker "N unread"
and the bell then always agree, and "Mark all read" is server-wide so the
next refresh is consistent; (b) a server-side `unread` count over all rows
returned alongside the list — exact even when unread rows lie outside the
100, but then the bell can show "12 unread" over an inbox whose visible rows
are all read.

➡️ (a). "Unread among what you can see" is the honest number; (b) invents a
disagreement between two screens to be right about rows nobody can reach.

**Owner:** (a). No `unread` field on the wire; the selector stays as it is.

---

❓ **Q12 — Read state.** `readAt` is per **user** (every device sees it), set
server-side. Client: `markRead(id)` flips locally at once and POSTs; on
failure the local flip stands and the next wholesale refresh restores the
server truth (self-healing, no rollback code); `markAllRead` likewise. The
binding ADR-0011 rule — accept/decline marks the `friend_request` row read
inside the mutation — is extended to proposals: accept/decline of a
proposal marks the Partner's `pact_proposed` row read. Nothing else is
auto-read: a keeper's breach row stays unread until they open the inbox
(there is nothing to "act on" that would settle it).

➡️ As stated. Per-user is what "read" means; per-device read state would
need a device table for a feature nobody asked for.

**Owner:** Yes. `UPDATE notifications SET read_at = now() WHERE user_id =
me AND type = 'friend_request' AND friend_id = requester AND read_at IS
NULL` in accept and decline; the `pact_proposed` twin of it in the
proposal routes.

---

❓ **Q13 — Badge freshness.** The bell sits on Home. `refreshNotifications`
(friends idiom: in-flight guard, never throws) runs: at launch after
`adoptIdentity` and on foreground (the `_layout.tsx` hooks #17 adds, one
more call each); on Home tab focus (Home has no focus effect today — add
the same `useEffect` on `activeTab === 'home'` the other tabs use); on inbox
mount and pull-to-refresh; after `runSweep`'s refresh (the sweep writes rows
*for me*); after mutations that settle my rows (`acceptFriend`,
`declineFriend`, `acceptPact`, `declinePact`) and after a seal whose response
pact is `completed` (the seal transaction wrote me a row). No polling, no
interval (ADR-0011). Push (slice 9) is the only future real-time trigger.

➡️ As stated.

**Owner:** Yes. The bell is as fresh as the cache, and the cache refreshes
exactly when ADR-0011 said everything else does.

---

❓ **Q14 — Deep links.** Route **by type**, not by which ref is set:
`friend_request` / `friend_accepted` → Friends tab (`setTab('friends')` +
`router.back()`, as today); `pact_proposed` → Pacts tab (the incoming
Proposals section is there; the detail screen has no accept/decline);
`keeper_named`, `pact_accepted`, `pact_voided`, `pact_breach`,
`pact_completed` → `router.push('/pact/:pactId')`. A row whose pact is gone
lands on the existing "Pact not found — This pact is no longer on the
books" screen; a row whose friend is gone lands on the Friends tab where
nothing awaits. No new screens, no new copy.

➡️ As stated.

**Owner:** Yes. The existing not-found screen was written for "stale deep
links / notifications" — this is its job.

---

❓ **Q15 — Where the writers live.** One module, `server/lib/notifications.ts`:
`notify(handle: DbHandle, row: { userId, type, title, body, pactId?,
friendId? })` (a plain insert through the caller's transaction handle — the
`DbHandle` type `severance.ts` already exports) and a pure copy module
`server/lib/notification-copy.ts` — one function per event returning
`{ title, body }`, unit-tested, the only place copy exists. Call sites, each
**inside the transaction that makes the change** (wrapping the two routes
that are single statements today — `POST /friends/requests` and the mutual
branch of `POST /pacts` — in `db.transaction`):
- friends: send → `friend_request` to the addressee; accept → `friend_accepted`
  to the requester + mark; decline → mark only.
- pacts: create solo → `keeper_named` to the keeper; create mutual →
  `pact_proposed` to the partner; accept → `pact_accepted` to the proposer +
  mark; decline → mark only; cancel (active) → `pact_voided` to
  `row.keeperUserId` (solo keeper or mutual Partner alike) — the copy needs
  to know whether the cascade voided the partner's twin, so `voidActivePact`
  returns the ids it flipped (`.returning()` on both updates) instead of
  `void`; withdraw (pending) → nothing.
- seal route: when the conditional `UPDATE … WHERE status = 'active'`
  flipped a row (and only then) → `pact_completed` to creator and keeper.
- `sweepCreator`: per pact with ≥ 1 newly inserted miss → `pact_breach` to
  creator and keeper; per settlement flip → `pact_completed` or
  `pact_breach` (incomplete) to both.
- **Silent by construction**: `severPactsBetween` (block), `severPactsInvolving`
  (deletion) and `voidActivePact` itself never call `notify` — only the
  cancel route does, after the cascade — so block and deletion severance
  cannot announce anything without someone adding a call.

➡️ As stated. The seam is the transaction handle; the silence is the absence
of a call, provable by grep and by the block/deletion route tests.

**Owner:** Yes. `notify` is the only insert into `notifications` anywhere.

---

❓ **Q16 — Escalation and the late-run copy.** Inside `sweepCreator`'s
transaction, after the batch insert returns the new misses for a pact,
compute trailing consecutive misses over the pact's ledger (existing rows +
new — the sweep already read the ledger to find gaps); `≥ 3` → the urgent
title/body. The row carries the count of *newly recorded* misses ("A day" /
"3 days went unsealed"), so a late cron run yields one row per pact, not one
per day. Never stored (ADR-0013).

➡️ As stated — it is the engine's rule, moved to the writer.

**Owner:** Yes.

---

❓ **Q17 — The transition merge.** The prompt asks how local and server rows
coexist. After Q1 they never do: the client change deletes `notices.ts`,
`ledgerDelta`, `noticesFor`, the `cancelPact` note and `checkIn`'s optimistic
note, and the v8 wipe discards every device-minted row. Between the
writers' deploy (sub-issue B) and the client update (C) the server writes
rows nobody reads; the first refresh after C shows them, unread, once. With
no production users (ADR-0004) that is a dev-only artifact. Options: (a)
accept; (b) mark everything read on the first refresh after a wipe (wrong
on a new device); (c) ship B and C together.

➡️ (a), and ship B and C close together anyway. A cutover, not a merge.

**Owner:** (a). The prompt's dual-author question was answered by slice 7
for the ledger and by Q1 here for the rows.

### Round 3 — the periphery (unblocked by Round 2)

❓ **Q18 — The copy.** Every string, server-side, in the app's voice (no
"has been told" that is not literally true — after this slice it *is* true,
so the creator's breach body may say "{keeper} has been told"). `{a}` are
usernames at write time; `{t}` the pact title; `{k}` newly recorded misses;
`{n}` trailing consecutive misses.

- `friend_request` → Addressee — "**{requester} wants to witness your habits**" /
  "Accept on the Friends tab and you become each other’s witnesses."
- `friend_accepted` → Requester — "**{addressee} is now your witness**" /
  "Name them keeper on your next pact."
- `keeper_named` → Keeper — "**{creator} named you keeper**" / "“{t}” — you’ll
  see every seal and miss from here on."
- `pact_proposed` → Partner — "**{proposer} proposes a mutual pact**" / "“{t}”
  — accept on the Pacts tab and the clock starts on your today."
- `pact_accepted` → Proposer — "**{partner} accepted your pact**" / "“{t}” is
  live for both of you. The clock starts now."
- `pact_voided` → Keeper (solo) — "**{creator} broke “{t}”**" / "The contract
  you witnessed is void. Its record stays."
- `pact_voided` → Partner, twin voided by the cascade — "**{partner} broke
  “{t}”**" / "A mutual pact dies as one — your twin is void too. The record
  stays."; Partner whose twin had completed — same title / "Your completed
  twin stands."
- `pact_breach` (misses) → Creator — "**You missed “{t}”**" / "A day went
  unsealed. {keeper} has been told." (`{k}` > 1: "{k} days went unsealed.
  {keeper} has been told."); urgent (`{n}` ≥ 3) — "**{n} misses in a row on
  “{t}”**" / "“{t}” is slipping. One seal today turns it around." →
  Keeper — "**{creator} missed “{t}”**" / "A day went unsealed. You’re their
  witness." (`{k}` > 1 likewise); urgent — "**{n} misses in a row on
  {creator}’s “{t}”**" / "They’re slipping. A word from you might help."
- `pact_completed` (goal reached) → Creator — "**Goal reached. Pact sealed.**" /
  "“{t}” hit {target} {unit}. {keeper} can see it sealed." → Keeper —
  "**{creator} reached their goal**" / "“{t}” hit {target} {unit}. Sealed and
  on the record."
- `pact_completed` (term settled) → Creator — "**Pact completed in full**" /
  "“{t}” ran its course. {keeper} can see it completed." → Keeper —
  "**{creator} completed “{t}”**" / "Kept to the end. Witnessed."
- `pact_breach` (settled incomplete) → Creator — "**A pact ran out of days**" /
  "“{t}” ended before the habit stuck. There is always a next pact." →
  Keeper — "**{creator}’s “{t}” ended incomplete**" / frequency: "The term
  closed short of 80 %. The record stays." goal: "The term closed short of
  the target. The record stays."

➡️ As stated; the copy module is the spec, its tests pin every branch.

**Owner:** Yes. Short, honest, in the metaphor.

---

❓ **Q19 — The client shape.** `src/store/types.ts`: `NotificationType` +
four; `sentAt: string` (ISO), `readAt?: string` (ISO). `src/lib/
notifications.ts` (pure, RN-free like `pacts.ts`): `ApiNotification`,
`NotificationsPayload`, `normalizeNotifications` (null → undefined),
unit-tested. `src/lib/api.ts`: `listNotifications`, `markNotificationReadApi`,
`markAllNotificationsReadApi`. `src/lib/dates.ts`: `formatSentAt`.
`use-store.ts`: `refreshNotifications` (guard `refreshingNotifications`,
refuses before adoption like the others, replaces `notifications`
wholesale); `markRead` / `markAllRead` become optimistic + POST (return
`Promise<void>`, never throw to screens); the four minting sites are
deleted; `runSweep` calls `refreshNotifications` after `refreshPacts`;
`acceptFriend` / `declineFriend` / `acceptPact` / `declinePact` add it after
their graph refresh; `checkIn` adds it when the response pact is
`completed`; persist v8 → bare state. `src/lib/notices.ts` and its test are
deleted; `vitest.config.ts` swaps them for `src/lib/notifications.test.ts`
and the `formatSentAt` cases in a `dates.test.ts`. `src/app/inbox.tsx`:
`typeStyle` gains `keeper_named` (QuillIcon, `blushSoft`), `pact_proposed`
(MutualIcon, `periwinkleSoft`), `pact_accepted` (MutualIcon, `mintSoft`),
`pact_voided` (CloseIcon, `failedSoft`); `sentAt` → `formatSentAt`; the
entrance delay is capped (`Math.min(index, 8)`) so a full window does not
animate for eight seconds; refresh on mount and a `RefreshControl` like
Friends; the kicker copy stays. `src/screens/home.tsx`: the Home-tab focus
effect. `useUnreadCount` unchanged.

➡️ As stated — the friends idiom, copied a third time (ADR-0008).

**Owner:** Yes.

---

❓ **Q20 — Docs and copy sites.** README "Notifications" (server rows for the
nine events, bell = unread, inbox = the newest 100; the daily reminder stays
a local notification), "Accountability engine"/"Sweep" (the sweep writes
breach and settlement rows for creator and keeper), "Backend status" and
"Persistence" (notifications server-side, cached locally; only push
remains), "Structure" (`server/routes/notifications.ts`). CLAUDE.md: the
"What this is" sentence "Check-ins and notifications are still on-device"
goes; the slice-7 (#34) "Sweep and notices" note loses "notices" (`notices.ts` is
gone; the bell is a server-replaced cache on the ADR-0011 hooks).
`docs/backend-setup.md` "Not wired yet" → push only. Copy: the create footer
becomes literally true — "Your keeper is told the moment it’s sealed, and
sees every seal and miss." (amending #21's wording); the mutual footer
"They’ll find the proposal on their Pacts tab…" stays (now also in their
inbox — say so: "They’ll find the proposal in their inbox and on their Pacts
tab."); `settings.tsx`'s footer "pacts live on this device until the server
learns them" is already false after slice 5 and is deleted here. `schema.ts`
comments on `daily_reminder` (unused, undroppable) and
`notifications.deleted_at` (unused).

➡️ All of it, in the same PR as the client change.

**Owner:** Yes.

---

❓ **Q21 — Tests.** Route tests over local Postgres (harness prior art;
`trackNotification` or cleanup by user cascade — the FK cascades on user
delete, so `cleanupCreated` needs no new list). `server/routes/
notifications.test.ts`: 401 ×3; `GET` returns only the caller's rows,
newest first, capped at 100 (seed 101 → 100 back, the oldest missing), ISO
`sentAt`, `readAt: null`; `POST /:id/read` → 200 + `readAt` set, repeat →
200 unchanged, another user's row / unknown id → 404; `read-all` → every
unread row read, repeat → 200. Writers, in the existing suites: friends —
send writes one `friend_request` to the addressee with `friendId` =
requester, stored copy, `not_found`/`self`/`duplicate` write nothing;
accept writes `friend_accepted` to the requester and marks the addressee's
request row read; decline marks read and writes nothing; withdraw (`DELETE`
pending), remove, block, unblock write nothing (block: the severance case
from #13 — no rows for either side). Pacts — solo create writes
`keeper_named` to the keeper; mutual create writes `pact_proposed` to the
partner; accept writes `pact_accepted` to the proposer and marks the
partner's row read; decline marks, writes nothing; withdraw nothing; cancel
active solo → `pact_voided` to the keeper; cancel active mutual → one row to
the partner with the "twin is void too" body; partner's completed twin →
the "stands" body; the creator receives nothing; seal reaching the target →
`pact_completed` to both, exactly once across two open days sealed twice
(the conditional flip gates it); a below-target seal writes nothing.
Sweep — new misses → `pact_breach` to creator and keeper with the count in
the body; three trailing misses → the urgent title; a second sweep writes
nothing; settlement completed → `pact_completed` ×2; incomplete →
`pact_breach` ×2; expired goal below target → `pact_breach` ×2 with the
goal body. Cron — a creator who never called anything gets their rows from
the cron run; a duplicate run adds none. Deletion (#25) — the user's rows
gone. Unit: `notification-copy.test.ts` (every branch of Q18);
`src/lib/notifications.test.ts` (normalizer); `formatSentAt` at 0 s, 59 s,
1 min, 59 min, same day, yesterday across a midnight, older, other year.
Manual (CLAUDE.md loop, two accounts): request → B's bell; accept → A's
bell and B's row read; solo pact → B's `keeper_named` → tap → detail;
proposal → B's inbox → tap → Pacts tab; cancel → B's `pact_voided`; a
missed day + `curl` the cron → both bells.

➡️ Yes.

**Owner:** Yes.

---

❓ **Q22 — Sub-issue split.** A: **server — table routes and the copy
module** (`server/lib/notifications.ts`, `notification-copy.ts` + tests,
enum migration, `server/routes/notifications.ts` + tests; independent).
B: **server — the writers** (friends, pacts, seal, `sweepCreator`,
`voidActivePact` return, the marks; tests in each suite; blocked by A, #15,
#19, #20, #33). C: **client + docs** (types, api, normalizer, store,
inbox, Home focus, formatter, delete `notices.ts`, persist v8, README/
CLAUDE.md/backend-setup, copy; blocked by A, B, #21, #34).

➡️ Three, in that order.

**Owner:** Agreed.

---

❓ **Q23 — ADR set.** (1) Server-written notification events — authorship in
the writer's transaction, the counterpart/both-parties principle, copy
composed and stored server-side, the taxonomy fixed and grown once; (2) the
inbox is a log, not a queue — immutable rows, read state the only mutation,
instants rendered relatively, a bounded read with no purge, unread derived
from the window, no reminder rows. Retention, routes, cadence details and
copy are decisions, not ADRs.

➡️ Two.

**Owner:** Two.

---

❓ **Q24 — What slice 9 inherits.** Every row type is a push candidate; the
push payload is the row's `title`/`body` plus `type`/`pactId`/`friendId`
for routing, sent by the same `notify` call site (a `sendPush` hook after
commit, never inside the transaction). Rows the recipient's *own* action
produced with the app in hand (the creator's `pact_completed` from a seal)
are the one class slice 9 may suppress. The daily reminder is a push (or the
local notification) and never a row.

➡️ State it crisply in the hand-offs; decide nothing about transport here.

**Owner:** Agreed.

### Round 4 — frontier check

❓ **Q25 — Two devices, two open days, one goal pact.** Both seals cross the
target; the conditional flip succeeds once; `pact_completed` is written by
the seal that flipped it — once.

➡️ Fine as designed (the gate is the flip, not the sum).

**Owner:** Fine.

---

❓ **Q26 — Overlapping cron runs.** Run 2 blocks on the unique index until
run 1 commits, then its insert returns zero rows → no breach row; its
settlement update matches zero rows → no settlement row.

➡️ Idempotent by construction, inherited from ADR-0012/ADR-0021; the cron
test's duplicate-run case asserts zero rows.

**Owner:** Fine.

---

❓ **Q27 — Deleted accounts.** Rows *to* a deleted user are hard-deleted at
deletion (ADR-0016). Rows *about* them keep their frozen copy; `friend_id`
points at the tombstone. Pacts they kept stay active with their creators,
so the sweep keeps writing keeper-side rows to the tombstone for the rest
of those terms — bounded, unseen (no session can read them), harmless.

➡️ Accept; no recipient-liveness check in `notify`.

**Owner:** Accept.

---

❓ **Q28 — Index and scale.** The list read is `WHERE user_id = ? ORDER BY
sent_at DESC LIMIT 100`; the existing `(user_id, read_at)` index narrows to
the user; sorting a few hundred rows is nothing. A `(user_id, sent_at)`
index is a one-liner if it ever shows.

➡️ No new index.

**Owner:** None.

---

❓ **Q29 — Rate limiting, web, reminders toggle.** The three routes read and
write the caller's own rows (no oracle, no fan-out) — no limiter. Web: the
inbox works on web (it is just a list); push does not (slice 9).
`remindersEnabled` / `notificationTime` are untouched (slice 3 syncs the
toggle; slice 9 reads it).

➡️ Nothing to do.

**Owner:** Nothing.

Frontier empty.

---

## Decisions

1. **Server-written, in the writer's transaction.** Every notification row
   is inserted by the server inside the transaction of the change it
   announces, through one helper (`notify` in `server/lib/notifications.ts`)
   — the only insert into `notifications` anywhere. The client never
   composes a notification: `notices.ts` (`noticesFor`, `ledgerDelta`),
   `cancelPact`'s self-note and `checkIn`'s optimistic note are deleted;
   `notifications` becomes a server-replaced cache (ADR-0008 idiom).
2. **Copy is composed and stored server-side** at write time
   (`server/lib/notification-copy.ts`, pure, unit-tested); `pact_id` /
   `friend_id` are for deep links only. Names are frozen as written.
3. **Taxonomy, fixed here and grown once.** Enum gains `keeper_named`,
   `pact_proposed`, `pact_accepted`, `pact_voided` (appended; `ALTER TYPE …
   ADD VALUE`). Events and recipients per the Q3 table; incomplete
   settlement reuses `pact_breach`. Nothing for friend decline / withdraw /
   remove / block / unblock, proposal decline / withdraw, block or deletion
   severance, or reminders.
4. **User actions notify the counterpart; record events notify both
   parties.** No self-notifications for acts (the "You voided" note dies);
   misses, settlements and goal completions go to creator and keeper.
5. **The inbox is a log, not a queue.** Rows are immutable except `read_at`;
   nothing is ever retracted; `notifications.deleted_at` stays unused and
   documented; dangling links land on the existing "no longer on the books"
   screen or a tab where nothing awaits.
6. **Timestamps are instants**: `sentAt` / `readAt` ISO strings on the wire
   and in the client type; a pure hand-rolled `formatSentAt` renders them
   (Hermes has no `Intl.RelativeTimeFormat`).
7. **Persist v8 discards** device-minted rows (v4–v7 precedent); nothing
   migrates.
8. **The daily reminder writes no row**; `daily_reminder` stays in the
   enum unused (Postgres cannot drop enum values), documented.
9. **Routes**: `GET /notifications` (newest 100, no pagination, `{
   notifications }`), `POST /notifications/:id/read` (own rows, 404
   otherwise, idempotent), `POST /notifications/read-all` (server-wide);
   401 anonymous; no delete/dismiss; no sidecar.
10. **No retention purge**; the read window is the retention the user sees.
    A 90-day purge is one statement in the cron family if storage ever
    matters.
11. **Unread is client-derived** from the cached window; `useUnreadCount`
    is unchanged; the bell and the inbox kicker always agree; no `unread`
    field on the wire.
12. **Read state is per user**, server-side; client marks are optimistic
    and idempotent with no rollback (the next refresh heals). Accept/decline
    of a friend request marks its `friend_request` row read (ADR-0011);
    accept/decline of a proposal marks its `pact_proposed` row read. Nothing
    else is auto-read.
13. **Cadence** (ADR-0011, no polling): `refreshNotifications` at launch
    after adoption, on foreground, on Home tab focus, on inbox mount and
    pull-to-refresh, after `runSweep`, after `acceptFriend` /
    `declineFriend` / `acceptPact` / `declinePact`, and after a seal whose
    response pact is `completed`.
14. **Deep links route by type**: friend events → Friends tab;
    `pact_proposed` → Pacts tab; every other pact event → `/pact/:id`.
15. **Writers**: friends send/accept(+mark)/decline(mark); pacts solo create
    (`keeper_named`), mutual create (`pact_proposed`, the route wrapped in a
    transaction), accept (`pact_accepted` + mark), decline (mark), cancel
    active (`pact_voided` to `keeperUserId`; `voidActivePact` returns the
    ids it flipped so the copy can say whether the partner's twin died or
    stood); seal route (`pact_completed` ×2 iff the conditional flip
    affected a row); `sweepCreator` (`pact_breach` per pact with newly
    inserted misses, `pact_completed`/`pact_breach` per settlement, to
    both). `severPactsBetween`, `severPactsInvolving` and `voidActivePact`
    never call `notify`.
16. **Escalation** computed in the sweep transaction from the ledger
    (trailing consecutive misses ≥ 3 → urgent copy); the breach row carries
    the count of newly recorded misses — one row per pact per run.
17. **Cutover, not merge**: no dual period; rows written between the
    writers' deploy and the client update surface once as unread —
    accepted (no production users).
18. **Copy** as in Q18; the creator's breach body may now say "{keeper} has
    been told" because it is true.
19. **Client shape** as in Q19 (types, `src/lib/notifications.ts`, api
    functions, store actions, inbox `typeStyle` + formatter + capped
    entrance delay + refresh/pull, Home focus effect).
20. **Docs and copy** as in Q20, in the same PR as the client change; the
    create footer becomes "Your keeper is told the moment it’s sealed, and
    sees every seal and miss."; the settings footer line is deleted.
21. **Tests** as in Q21: route matrix, writer assertions in each existing
    suite (including silence for block/withdraw/remove/decline), cron and
    deletion cases, pure copy/normalizer/formatter tests, manual two-account
    loop.
22. **Three sub-issues**: A routes + copy module; B writers; C client +
    docs.
23. **Two ADRs**: ADR-0023,
    ADR-0024.
24. **Slice 9 inherits** every row type as a push candidate with the row's
    stored copy as payload; the creator's own-seal `pact_completed` is the
    one class it may suppress; reminders push but never store.
25. No new index; no rate limiting; web inbox works; `remindersEnabled` /
    `notificationTime` untouched.
26. Deleted accounts: rows to them are purged at deletion (ADR-0016); rows
    about them keep frozen copy; keeper-side rows may keep landing on a
    tombstone for the rest of a kept term — accepted.
27. Sequencing: server after #15, #19, #20, #33; client after #21,
    #34; slice 9 after all of it.

ADR-0011 is **extended** (its two friend events join a nine-event taxonomy;
its "row-shape question" is answered). ADR-0013 / ADR-0022 are
**fulfilled**: `notices.ts` is deleted as
they foresaw. ADR-0006's "naming a keeper notifies" and "partner notified"
become literally true.

---

## Proposed ADRs

Two durable decisions earn ADRs. Both are written as
`docs/adr/draft-8-<slug>.md`; numbers were assigned by the integrator (next
free: 0023).

### ADR-0023 — `docs/adr/0023-server-written-notification-events.md`

```markdown
# ADR 0023: Notifications are server-written events — the writer of a change writes the row in its transaction, user actions notify the counterpart, record events notify both parties, and copy is composed once, server-side

Date: 2026-09-14
Status: accepted
Extends ADR-0011 (the two friend events become part of a nine-event
taxonomy; the row-shape question it left open is answered here). Fulfils
ADR-0013 and ADR-0022 (the client's interim notice minting retires).

## Context

Every inbox row is minted on the device: the client composes breach,
settlement and goal-completed notes from what it happens to observe,
`cancelPact` writes a receipt to the person who just tapped it, and friend
and proposal events write nothing at all (issue #1 and ADR-0006 chose honest
silence over fabricated rows). The `notifications` table has existed since
ADR-0001 — `title` and `body` `NOT NULL`, `pact_id` / `friend_id` refs, a
five-value type enum — with no route touching it. Three prior decisions
shape the fix. ADR-0011 fixed the friend events (request → Addressee,
accepted → Requester; refusals and severances are never announced) and left
the row shape to this slice. Slice 7 decided that accountability events
derive from changes to the record and that the writer of a change writes
its event in the same transaction — `sweepCreator` for misses and
settlements, the seal route for goal completion — so that a duplicated or
overlapping cron run cannot double-write. ADR-0006 promised, in so many
words, that naming a keeper *notifies* and that a voided mutual pact's
partner is *notified*; neither has been true. The push slice will need
server-composed strings for its payloads whatever this slice decides.

## Decision

- **Authorship.** Every notification row is inserted by the server, inside
  the transaction of the change it announces, through one helper —
  `notify(handle, row)` in `server/lib/notifications.ts`, the only insert
  into `notifications` in the codebase. The client never composes a
  notification: `src/lib/notices.ts` (`noticesFor`, `ledgerDelta`), the
  `cancelPact` note and `checkIn`'s optimistic note are deleted, and the
  client's `notifications` array becomes a server-replaced cache on the
  friends idiom (ADR-0008).
- **Copy lives once, server-side.** `server/lib/notification-copy.ts` is a
  pure module, one function per event returning `{ title, body }`, unit-
  tested; the row stores the strings as written. `pact_id` and `friend_id`
  are for deep links only, never for re-deriving copy. Names are frozen at
  write time: a renamed friend stays as they were called; a deleted
  account's old username survives in *other users'* rows exactly as their
  witnessed pacts survive in creators' Archives (ADR-0016).
- **Principle.** *User actions notify the counterpart; record events notify
  both parties.* Sending a request, accepting one, naming a keeper,
  proposing, accepting a proposal and breaking a pact are acts — the other
  person hears; the actor has the screen they used and the Archive as the
  receipt. A miss, a settlement and a goal completion are things the record
  did — creator and keeper both hear, the creator included when their own
  seal crossed the line.
- **Taxonomy, grown once.** `notification_type` gains `keeper_named`,
  `pact_proposed`, `pact_accepted` and `pact_voided` (appended; drizzle-kit
  emits `ALTER TYPE … ADD VALUE`, as migration 0002 did). Events:
  `friend_request` → Addressee on send; `friend_accepted` → Requester on
  accept; `keeper_named` → Keeper on solo creation; `pact_proposed` →
  Partner on a mutual proposal; `pact_accepted` → Proposer on acceptance;
  `pact_voided` → the broken pact's keeper on the creator's cancel (for a
  mutual twin that is the Partner, told whether the cascade voided their
  twin or their completed twin stands); `pact_breach` → Creator and Keeper
  per pact with newly recorded misses (one row per pact per sweep run,
  carrying the count; trailing consecutive misses ≥ 3, computed from the
  ledger inside the transaction, select the urgent copy — never stored,
  ADR-0013) and per settlement `incomplete`; `pact_completed` → Creator and
  Keeper on goal completion (written by the seal transaction only when its
  conditional status flip affected a row) and on settlement `completed`.
  Nothing is written for friend decline, withdraw, remove, block or
  unblock (ADR-0011), proposal decline or withdraw (ADR-0006: a proposal
  that never binds leaves no record), block-driven or deletion-driven
  severance (ADR-0007/0009/0016: the other side observes a removal), or the
  daily reminder (see ADR-0024). `daily_reminder`
  stays in the enum unused — Postgres cannot drop an enum value.
- **Silence by construction.** `severPactsBetween`, `severPactsInvolving`
  and `voidActivePact` never call `notify`; only the cancel route does,
  after the cascade, using the ids `voidActivePact` now returns. A block or
  a deletion cannot announce anything unless someone adds a call.
- **Read-marking inside mutations** (ADR-0011, extended): accepting or
  declining a friend request marks its `friend_request` row read; accepting
  or declining a proposal marks its `pact_proposed` row read.

## Considered options

- **Keep minting on the client, add server rows only where push needs
  them.** Rejected: two authors, two copies of the copy, and a partner's
  device could never see the creator's row.
- **Type + refs, client-composed copy.** Rejected: the client cache lacks
  exactly the referenced rows that matter (declined and withdrawn proposals
  never travel; deleted accounts' pacts are soft-deleted), and push needs
  server strings anyway.
- **A `pact_incomplete` type.** Rejected: the engine has used `pact_breach`
  for "ran out of days" from the start; an incomplete term is a breach of
  the 80 % contract and renders with the breach tint.
- **Rows for proposal decline, withdraw, and block severance.** Rejected:
  a refusal or a severance is never announced (ADR-0011, ADR-0009).
- **A receipt row to the actor** (the existing "You voided" note).
  Rejected: noise; the Archive is the receipt.

## Consequences

- The keeper nudge that has been dark since slice 5 lights: keepers receive
  breach, settlement, completion, naming and voiding rows.
- ADR-0006's "naming a keeper notifies" and "partner notified", and the
  create footer's "your keeper is told", become literally true.
- The push slice inherits every row type as a push candidate with the
  stored copy as payload; the send hook belongs after commit, never inside
  the transaction.
- Rows may keep landing on an anonymized (deleted) keeper for the remainder
  of a kept pact's term — unseen, bounded, accepted.
```

### ADR-0024 — `docs/adr/0024-inbox-is-a-log-not-a-queue.md`

```markdown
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
```

---

## CONTEXT.md additions

Add a `## Notifications` section after `## Check-ins`:

**Notification**:
One inbox row: an event about the record, written by the server inside the
transaction of the change it announces, with its copy composed there and
stored as written. Immutable except for its read state. Nine events earn
one: a friend request and its acceptance, being named Keeper, a Proposal
and its acceptance, a pact voided by its Creator, misses, and the two
settlement verdicts. _Avoid_: "notice" (the old device-minted word),
"alert", "push" for the stored row (a push is how a row may travel).

**Inbox**:
The newest hundred of a user's Notifications, newest first — a log of what
happened, never a queue of what to do. What awaits an answer lives on the
Friends and Pacts tabs and their badges. Nothing in the Inbox is ever
retracted; a row whose pact or request is gone still says what happened.
_Avoid_: "feed", "activity".

**Unread**:
A Notification without a `readAt`. The bell counts unread rows in the
Inbox window; reading is per account, so every device agrees. Answering a
request or a Proposal reads its row; nothing else reads itself. _Avoid_:
"new", "pending" for a row.

**Nudge**:
The Keeper's side of an accountability Notification — a miss, a settlement,
a completion on a pact they witness. It exists only when the Ledger recorded
the event; the Keeper is never told anything the record does not hold.
_Avoid_: "reminder" (that is the daily local notification, which writes no
row).

**Reminder**:
The daily local notification at the user's notification time. A nudge to
act, not an event about the record — it never becomes an Inbox row.
_Avoid_: "notification" without the qualifier.

Existing entries stand. Optional edit to **Keeper**: "…because naming them
*is* the consent to be seen — and naming them tells them (ADR-0023)."

---

## PRD draft

**Title:** PRD: notifications and the inbox — server-written events, the nine-event taxonomy, real timestamps, per-account read state, the log-not-queue inbox (slice 8)

PRD from the 2026-09-14 grilling session on slice 8 (see
`docs/grill-outcomes/8-notifications.md` for the full record). Decisions are
recorded durably in ADR-0023
(authorship in the writer's transaction, the counterpart / both-parties
principle, server-composed copy, the taxonomy — extends ADR-0011, fulfils
ADR-0013 and ADR-0022) and ADR-0024 (immutable rows, instants, read state,
bounded read, no reminder rows); domain vocabulary in `CONTEXT.md`
(Notification, Inbox, Unread, Nudge, Reminder). Builds on ADR-0006/0007/
0009/0011/0012/0013/0016/0021/0022 and issues #15, #19–#21, #25, #33 and
#34, which must land first as noted per sub-issue.

### Problem Statement

The inbox is a device-local fiction. Every row is minted by client code
from whatever that device happens to observe, stamped with display strings
(`'Just now'`, `'While you were away'`) that cannot cross devices, and
marked read with the literal `'read'`. A friend request, an acceptance, a
proposal, a voided twin — none of them write anything, so the only way to
learn that someone knocked is to open the right tab; a keeper is never told
of a miss, a completion or a broken contract on a pact they witness, though
ADR-0006 promised "naming a keeper notifies" and "partner notified". The
creator's own breach notice depends on their device having triggered the
sweep, which the cron is about to make untrue. Sign out and the inbox is
gone; sign in on a tablet and it is empty. The `notifications` table has
existed since the first migration with no route, no writer and a
`daily_reminder` type that implies a row per morning nobody wants. And the
first server slice to touch it must decide whether the inbox is a queue to
be tidied or a log to be read.

### Solution

Notifications become server-written events. The thing that changes the
record writes the row in the same transaction — the friends routes for
requests and acceptances, the pacts routes for naming, proposing, accepting
and breaking, the seal transaction for goal completion, `sweepCreator` for
misses and settlements — through one helper, with copy composed once,
server-side, and stored as written. User actions notify the counterpart;
record events notify both parties, so keepers finally hear. The client
stops minting entirely: the inbox is a server-replaced cache on the friends
idiom, refreshed on the ADR-0011 cadence, with ISO instants rendered
relatively and per-account read state that every device shares. The inbox
is a log, not a queue: rows are never retracted, the newest 100 are read,
nothing is purged, the bell counts unread rows in the window, and the daily
reminder stays a reminder. Persist v8 discards the device-minted rows.

### User Stories

1. As a user, I want to be told in my inbox when a friend requests me, accepts me, names me keeper, proposes a mutual pact or accepts mine, so that I learn of it without guessing which tab to open.
2. As a keeper, I want a row when the pact I witness records a miss, escalates, completes, settles or is broken by its creator, so that witnessing is something I can actually do.
3. As a creator, I want my breach and settlement rows to arrive whether my device or the cron closed the day, so that the notice does not depend on who knocked.
4. As a creator, I want the row for a goal I reached, so that the ledger crossing my target is marked — and no row for a pact I broke myself, because I was there.
5. As a user, I want the same inbox on every device, read state included, so that reading on my phone reads it on my tablet.
6. As a user, I want real times on my rows ("12 min ago", "Yesterday · 21:04"), so that the inbox tells me when, not just that.
7. As a user, I want the bell to count exactly the unread rows I can open, so that its number never contradicts the inbox.
8. As a user answering a request or a proposal from its tab, I want its row read automatically, so that I am not asked to dismiss what I already acted on.
9. As a user tapping an old row whose pact is gone, I want an honest "no longer on the books" rather than a crash or a vanished row, so that the log stays a log.
10. As a blocked or unfriended user, I want nothing new in my inbox, so that a severance never signals.
11. As a partner whose proposal was declined or withdrawn, I want no row, so that a refusal is never announced.
12. As a user, I want no row every morning from the reminder, so that real events are not buried.
13. As a user with device-minted rows, I want the upgrade to start the inbox from the server's record rather than migrate strings that carry no time, so that nothing fabricated survives.
14. As a reader of the code, I want copy to exist in exactly one server module under test, so that the push slice reuses it verbatim.
15. As a reader of the docs, I want README, CLAUDE.md and the create footer to state what is now true — the keeper *is* told — so that the spec and the code agree.

### Implementation Decisions

**Schema / migration.** `notification_type` gains `keeper_named`,
`pact_proposed`, `pact_accepted`, `pact_voided`, appended in
`server/db/schema.ts` (comment: appended so drizzle-kit emits `ALTER TYPE …
ADD VALUE`, the 0002 precedent); hand-verify the generated SQL. Comments:
`daily_reminder` is unused (a reminder writes no row; Postgres cannot drop
an enum value); `notifications.deleted_at` is unused (rows are never
retracted). No new index; no other change. The migration takes the next
free number at implementation time (after #15's `0003` and #23's tables).

**Server — `server/lib/notification-copy.ts` (pure).** One exported function
per event, returning `{ title, body }`; inputs are plain strings/numbers
(usernames as stored at write time, pact title, target/unit, counts,
verdict, pact type, whether the partner's twin was voided). The strings are
exactly those in the outcome's Q18. Unit-tested branch by branch
(`notification-copy.test.ts`).

**Server — `server/lib/notifications.ts`.** `notify(handle: DbHandle, row:
{ userId; type; title; body; pactId?: string | null; friendId?: string |
null })` — a single insert through the caller's transaction handle
(`DbHandle` from `severance.ts`); `wireNotification(row)` — the projection
`{ id, type, title, body, sentAt: ISO, readAt: ISO | null, pactId, friendId
}` kept in lockstep with the client's `ApiNotification`; `markRead(handle,
{ userId, type, friendId? , pactId? })` — `UPDATE … SET read_at = now()
WHERE user_id = ? AND type = ? AND (friend_id = ? | pact_id = ?) AND read_at
IS NULL`. `notify` is the only insert into `notifications` in the codebase
(grep-clean acceptance criterion).

**Server — `server/routes/notifications.ts`** (mounted `app.route(
'/notifications', …)` behind the session middleware). `GET /` → 401
anonymous; 200 `{ notifications }` — `WHERE user_id = me ORDER BY sent_at
DESC, id DESC LIMIT 100`. `POST /:id/read` → 401; `UPDATE … WHERE id = ? AND
user_id = me AND read_at IS NULL`; 404 when no row with that id belongs to
the caller (one select or a returning count on a non-conditional predicate
— either way another user's row is 404, a re-read is 200); 200 `{ ok: true
}`. `POST /read-all` → `UPDATE … WHERE user_id = me AND read_at IS NULL`;
200 `{ ok: true }`. No delete, no single-row GET, no pagination, no
sidecar, no limiter.

**Server — the writers (ADR-0023).**
Each call inside the transaction that makes the change; wrap
`POST /friends/requests` and the mutual branch of `POST /pacts` in
`db.transaction` (they are single inserts today).
- `POST /friends/requests` (`sent` only): `friend_request` → `target.id`,
  `friendId = me.id`. `not_found` / `self` / `duplicate` write nothing.
- `POST /friends/:id/accept`: `friend_accepted` → `row.requesterId`,
  `friendId = me.id`; `markRead(tx, { userId: me.id, type: 'friend_request',
  friendId: row.requesterId })`.
- `POST /friends/:id/decline`: `markRead` only.
- `DELETE /friends/:id`, `/block`, `/unblock` (#15): no call. Block
  severance stays silent because `severPactsBetween` never calls `notify`.
- `POST /pacts` solo: `keeper_named` → `keeperUserId`, `pactId = row.id`,
  `friendId = me.id`. Mutual: `pact_proposed` → `keeperUserId` (the
  Partner), same refs.
- `POST /pacts/:id/accept` (inside the existing transaction, after the
  twin insert): `pact_accepted` → `row.creatorUserId`, `pactId = row.id`,
  `friendId = me.id`; `markRead(tx, { userId: me.id, type:
  'pact_proposed', pactId: row.id })`.
- `POST /pacts/:id/decline`: `markRead` only. Withdraw (cancel of a pending
  row): nothing.
- `POST /pacts/:id/cancel` (active branch): `voidActivePact` changes
  signature to return `{ voided: { id, creatorUserId }[] }` — the rows its
  two conditional updates actually flipped (`.returning(…)`); the route,
  in the same transaction, writes `pact_voided` → `row.keeperUserId`,
  `pactId = row.id`, `friendId = me.id`, with the partner-twin copy variant
  chosen by whether a second id came back (`isMutual` and the sibling
  flipped → "your twin is void too"; `isMutual` and it did not → "your
  completed twin stands"; solo → the keeper body). `severPactsBetween`
  (block) and `severPactsInvolving` (deletion, #25) ignore the return value
  and never notify.
- Seal route (`POST /pacts/:id/check-ins`, #19): when the conditional
  `UPDATE pacts SET status = 'completed' WHERE … AND status = 'active'`
  returns a row, `pact_completed` → creator (goal-reached creator copy) and
  → keeper (keeper copy), `pactId`. Never on `created: false`, never below
  target.
- `sweepCreator` (`server/lib/sweep.ts`, #20 + #33): per frequency
  pact whose batch insert returned ≥ 1 miss, compute trailing consecutive
  misses over the pact's ledger (existing + new, sorted by date) and write
  `pact_breach` → creator and → keeper with `k = newMisses.length` and
  `urgent = trailing ≥ 3`; per settlement flip (conditional update affected
  a row): `completed` → `pact_completed` ×2 (settled copy); `incomplete` →
  `pact_breach` ×2 (ran-out-of-days copy, frequency/goal body variant);
  the belt-and-braces goal completion in the sweep uses the goal-reached
  copy. The cron route (#33) needs no change; its summary may add
  `notifications` as a count.

**Client (ADR-0008 idiom; ADR-0024).**
- `src/store/types.ts`: `NotificationType` + the four; `sentAt: string`
  (ISO), `readAt?: string` (ISO). Comment: never composed on the client.
- `src/lib/notifications.ts` (pure, RN-free): `ApiNotification`,
  `NotificationsPayload = { notifications: ApiNotification[] }`,
  `normalizeNotifications` (null → undefined); `notifications.test.ts`.
- `src/lib/api.ts`: `listNotifications(token)`, `markNotificationReadApi(
  token, id)`, `markAllNotificationsReadApi(token)`.
- `src/lib/dates.ts`: `formatSentAt(iso: string, now = new Date()): string`
  — `< 60 s` "Just now"; `< 60 min` "{m} min ago"; same local calendar day
  "Today · HH:MM"; the previous local day "Yesterday · HH:MM"; else
  `formatShort(key)` plus `" " + year` when the year differs. `Date` getters
  only; zero-padded 24-hour time (matches `notificationTime`). Tests in a
  new `src/lib/dates.test.ts` with fixed instants (add to
  `vitest.config.ts`).
- `src/store/use-store.ts`: `refreshNotifications` (module-level
  `refreshingNotifications` guard; token required; refuses before
  adoption; `set({ notifications })` wholesale; never throws);
  `markRead(id)` / `markAllRead()` → optimistic local flip with
  `readAt = new Date().toISOString()` then the POST, errors swallowed
  (`__DEV__` warn), no rollback; delete the minting in `checkIn`,
  `cancelPact`, and the whole `notices.ts` path (`runSweep` calls
  `sweepPactsApi` → `refreshPacts()` → `refreshNotifications()`);
  `acceptFriend` / `declineFriend` / `acceptPact` / `declinePact` call
  `refreshNotifications()` after their graph refresh; `checkIn` calls it
  when the response pact's status is `completed`. Persist `version: 8`,
  `migrate` → bare state. `freshState` comment updated. `useUnreadCount`
  unchanged.
- `src/lib/notices.ts` + `notices.test.ts` (or `engine.*` if slice 7 has
  not renamed yet): deleted; `vitest.config.ts` include updated.
- `src/app/_layout.tsx`: `refreshNotifications()` beside the #17 launch
  (post-adoption) and foreground refreshes.
- `src/screens/home.tsx`: `useEffect` on `activeTab === 'home'` (and
  `meId`) → `refreshNotifications()`, mirroring the Friends/Pacts effects.
- `src/app/inbox.tsx`: `typeStyle` + `keeper_named` (`QuillIcon`,
  `colors.blushSoft`), `pact_proposed` (`MutualIcon`, `colors.
  periwinkleSoft`), `pact_accepted` (`MutualIcon`, `colors.mintSoft`),
  `pact_voided` (`CloseIcon`, `colors.failedSoft`); `<Small>{formatSentAt(
  n.sentAt)}</Small>`; entrance delay `160 + Math.min(index, 8) * 80`; tap
  routing by type — `friend_request` / `friend_accepted` → `setTab(
  'friends')` + `router.back()`; `pact_proposed` → `setTab('pacts')` +
  `router.back()`; otherwise `router.push('/pact/${n.pactId}')` when
  `pactId` is set (else back to the shelf); mount effect →
  `refreshNotifications()`; a `RefreshControl` like Friends. Design tokens
  only.
- Copy: create footer (solo) → "Your keeper is told the moment it’s
  sealed, and sees every seal and miss."; (mutual) → "They’ll find the
  proposal in their inbox and on their Pacts tab. The clock starts only
  when they accept."; delete `settings.tsx`'s "pacts live on this device…"
  footer line.

**Docs (same PR as the client).** README: "Notifications" (server rows for
the nine events; keepers hear; bell = unread in the newest 100; the daily
reminder stays local), "Sweep" (writes breach/settlement rows for creator
and keeper), "Backend status" / "Persistence" (only push remains),
"Structure" (`server/routes/notifications.ts`, `src/lib/notifications.ts`).
CLAUDE.md: the "What this is" status sentence (nothing domain-side is
on-device any more; push is the last slice); the "Sweep and notices" bullet
→ "Sweep and notifications" (server writes rows in the writer's
transaction; the client's `notifications` is a cache on the ADR-0011 hooks;
`notification-copy.ts` is the only copy). `docs/backend-setup.md` "Not
wired yet" → push only. `schema.ts` comments as above.

**Notifications for push (slice 9): none here.** `notify` gains a
post-commit send hook there, not a transaction-time one.

### Testing Decisions

A good test invokes the route, asserts status and shape, then asserts a
later read reflects the transition; writer tests assert *rows* (recipient,
type, refs, stored copy) via a direct `db.select` after the mutation, and
silence via a count of zero.

- **`server/routes/notifications.test.ts`** (harness prior art; seed rows
  directly through `notify`; users cascade-delete their rows so cleanup
  needs no new list): 401 for all three anonymous; `GET` returns only the
  caller's rows, newest first, `sentAt` ISO, `readAt: null`; 101 seeded →
  100 returned, the oldest absent; `POST /:id/read` sets `readAt` (200),
  repeat → 200 unchanged, another user's row → 404, unknown id → 404;
  `read-all` reads every unread row of the caller only, repeat → 200.
- **`server/lib/notification-copy.test.ts`**: every branch of Q18 (both
  recipients, singular/plural counts, urgent threshold, verdicts, pact
  types, twin voided vs. stands).
- **Writers in the existing suites.** `friends.test.ts`: send → exactly one
  `friend_request` to the addressee with `friendId` = requester and the
  stored title; `not_found` / `self` / `duplicate` → none; accept →
  `friend_accepted` to the requester + the addressee's request row read;
  decline → read, none new; withdraw / remove / block / unblock → none for
  either side (block: the #13 severance scenario, zero rows).
  `pacts.test.ts`: solo create → `keeper_named` to the keeper; mutual create
  → `pact_proposed` to the partner; accept → `pact_accepted` to the proposer
  + partner's row read; decline → read, none; withdraw → none; cancel active
  solo → `pact_voided` to the keeper, none to the creator; cancel active
  mutual → one to the partner with the "twin is void too" body; partner's
  completed twin → the "stands" body; seal reaching target → `pact_completed`
  to creator and keeper, exactly once across two open days sealed from
  "two devices"; below-target seal → none; `created: false` → none.
  Sweep tests (#20's file): new misses → `pact_breach` ×2 with `k` in the
  body; three trailing → urgent title; second sweep → none; settlement
  `completed` → `pact_completed` ×2; `incomplete` (frequency and expired
  goal) → `pact_breach` ×2 with the right body. `cron.test.ts` (#33):
  the never-opened creator's rows exist after the run; duplicate run adds
  none. `users.test.ts` (#25): the deleted user's rows are gone.
- **Pure client tests**: `normalizeNotifications`; `formatSentAt` at 0 s,
  59 s, 60 s, 59 min, 60 min the same day, 23:59 → 00:01 across midnight
  ("Yesterday"), two days, another year.
- **Manual two-account verification** on the real stack per CLAUDE.md: A
  requests B → B's bell; B accepts → A's bell, B's row read; A names B
  keeper → B's row → tap → detail; A proposes → B's row → tap → Pacts tab;
  A breaks a pact → B's `pact_voided`; backdate a due day by SQL, `curl` the
  cron → both bells; mark all read on one device, refresh the other.

### Out of Scope

- **Push** (slice 9): transport, device tokens, the app-icon badge, a
  post-commit send hook on `notify`, suppression rules, the reminder push.
- Retention purge, pagination or cursors, dismiss/delete, a per-device read
  state, a server-side unread count, rows for refusals or severances,
  reminder rows, notification settings/preferences (slice 3 syncs
  `remindersEnabled`; slice 9 reads it).
- Re-deriving copy on the client after a rename or deletion.

### Further Notes

- Accepted, not gaps: names frozen in old rows; the bell can read 0 while
  unread rows older than the newest 100 exist; keeper-side rows landing on
  an anonymized keeper for the rest of a kept term; the one-time unread
  burst between the writers' deploy and the client update (no production
  users, ADR-0004).
- Use the CONTEXT.md vocabulary: Notification, Inbox, Unread, Nudge,
  Reminder — and never "notice" or "engine".
- `notify` is the seam slice 9 attaches to; keep every writer routed
  through it.

### Suggested sub-issue split

1. **Server: notification routes, copy module, enum migration** —
   `server/db/schema.ts` + migration (four enum values, two comments),
   `server/lib/notification-copy.ts` + tests, `server/lib/notifications.ts`
   (`notify`, `markRead`, `wireNotification`), `server/routes/
   notifications.ts` + tests, `app.ts` mount. Blocked by: none.
2. **Server: the writers** — friends send/accept/decline (+ transaction on
   send), pacts create/accept/decline/cancel (+ `voidActivePact` return
   value, silence in severance), the seal route, `sweepCreator`; writer
   assertions in `friends.test.ts`, `pacts.test.ts`, the sweep and cron
   suites; the deletion assertion. Blocked by 1, #15, #19, #20, #33.
3. **Client + docs: server-backed inbox, real timestamps, read state,
   cadence, persist v8, delete `notices.ts`** — types, `src/lib/
   notifications.ts` + test, api functions, store actions and refresh
   triggers, `_layout.tsx` / `home.tsx` hooks, `inbox.tsx`, `formatSentAt`
   + tests, `vitest.config.ts`, copy sites, README / CLAUDE.md /
   backend-setup. Blocked by 1, 2, #21, #34.

---

## Outcome paragraph

**Outcome:** grilled to twenty-seven decisions; two ADRs (ADR-0023,
extending ADR-0011 and fulfilling ADR-0013 / ADR-0022, and ADR-0024)
record the durable ones, CONTEXT.md
gains Notification, Inbox, Unread, Nudge and Reminder, and the PRD draft
carries the spec. Rows are server-written, inside the transaction of the
change they announce, through one `notify` helper — the client never
composes a notification again (`notices.ts`, the "You voided" self-note and
the optimistic goal note die; persist v8 wipes the display-string rows).
Copy is composed once, server-side, and stored as written. The taxonomy
grows once, by four types (`keeper_named`, `pact_proposed`,
`pact_accepted`, `pact_voided`), under one principle: user actions notify
the counterpart, record events notify both parties — so keepers finally
hear of misses, settlements, completions, namings and voidings, and
ADR-0006's "naming a keeper notifies" becomes true; refusals, severances
and the daily reminder write nothing (the enum keeps `daily_reminder`
because Postgres cannot drop it). The inbox is a log, not a queue: rows are
immutable except per-account `readAt` (answering a request or proposal
reads its row), nothing is retracted, dangling links land on the existing
not-found screen, `GET /notifications` returns the newest 100 with no
purge, and the bell counts unread rows in that window on ADR-0011's
launch/foreground/tab-focus/post-mutation cadence — no polling. Timestamps
are ISO instants rendered by a hand-rolled formatter (Hermes lacks
`Intl.RelativeTimeFormat`). Feeds slice 9: every row is a push candidate
carrying its stored copy; the hook is post-commit on `notify`.

---

## Hand-offs

**Slice 9 — push (inherits the most; stated crisply):**

- **Which rows become pushes: all nine event types**, one push per row, at
  the moment the row is written — `friend_request`, `friend_accepted`,
  `keeper_named`, `pact_proposed`, `pact_accepted`, `pact_voided`,
  `pact_breach` (both recipients, both the plain and the urgent copy),
  `pact_completed` (both recipients). The payload is the row's stored
  `title` / `body` verbatim plus `{ type, pactId, friendId, id }` for
  routing (the same type-based routing the inbox uses: friend events →
  Friends tab, `pact_proposed` → Pacts tab, the rest → `/pact/:id`). The
  one class you may suppress: rows the recipient's own in-hand action
  produced — today that is only the creator's `pact_completed` from their
  own seal. Never push a reminder *row* — there is none; the reminder is a
  push (or the local notification) with no inbox trace.
- **Where to hook:** `notify` in `server/lib/notifications.ts` is the single
  seam; the send must run **after commit** (a transaction can roll back;
  a push cannot), e.g. the route/sweep collects written rows and sends once
  the transaction resolves. The sweep's rows are written by
  `sweepCreator` from both the device trigger and the cron; the cron's
  cadence (two daily UTC runs on Hobby) bounds their timeliness exactly as
  slice 7 stated.
- **Badge:** the app-icon badge (`setBadgeCountAsync`; iOS needs badge
  permission; `reminders.ts` currently sets `shouldSetBadge: false`) should
  mirror the client-derived unread count of the cached window, never a
  server count — the two must agree. Tapping a push should
  `refreshNotifications()` then route by type.
- **`remindersEnabled`** is still device-local (slice 3 syncs it); decide
  there whether "off" silences only the reminder or event pushes too — the
  inbox rows are written regardless.
- **Deleted keepers:** rows may be written to an anonymized user; the push
  layer must tolerate a recipient with no device tokens (it will have
  none — deletion removes sessions; add token removal to ADR-0016's step 4).

**Slice 7 — cron (#33/#34):** rows are written inside
`sweepCreator`'s transaction, attached to the misses the batch insert
returned and to settlement flips that affected a row; the duplicate-run
test must assert zero new notification rows; the cron summary may carry a
`notifications` count. Nothing in `server/routes/cron.ts` changes.

**Slice 3 — profile / settings:** usernames in existing rows are frozen at
write time; a rename does not rewrite the inbox (state it in the handle
discussion). `remindersEnabled` sync is yours; this slice does not touch it.

**Slices 1 / 2 — auth:** ADR-0016 already hard-deletes a user's rows;
nothing more. Social sign-ups' provisional usernames appear in rows as
they were at write time. No limiter on the notification routes.

**Slice 4 — friends (#15–#17 in flight):** sub-issue 2 here wraps
`POST /friends/requests` in a transaction and adds one `notify` to
send/accept and one `markRead` to accept/decline — land after #15 or
rebase over it; #16's Withdraw and #15's unblock stay silent by design.
#17's launch/foreground hooks gain one more call each.

**Slice 6 (#19–#21):** the seal route's conditional completion flip is the
gate for `pact_completed`; `notices.ts` (#21's `noticesFor`, slice 7's
`ledgerDelta`) is deleted by sub-issue 3 here — do not extend it further.

**Ops:** nothing new — no env, no cron, no dashboard.

---

## Integrated

Integrated 2026-09-14.

- ADRs: ADR-0023 (`docs/adr/0023-server-written-notification-events.md`),
  ADR-0024 (`docs/adr/0024-inbox-is-a-log-not-a-queue.md`). ADR-0011
  gained a one-line "Extended by ADR-0023" note; ADR-0013 and ADR-0022 are
  fulfilled, not amended; ADR-0006's "notifies" sentences become true
  without an edit.
- CONTEXT.md: `## Notifications` added after `## Check-ins` —
  **Notification**, **Inbox**, **Unread**, **Nudge**, **Reminder**;
  **Keeper** gained the "and naming them tells them (ADR-0023)" clause.
  Every other entry unchanged.
- GitHub issues (all `ready-for-agent`): PRD #35; sub-issues #36 (server:
  notification routes, `notification-copy.ts`, `notify` / `markRead` /
  `wireNotification`, the four appended enum values — blocked by none),
  #37 (server: the writers in friends / pacts / seal / `sweepCreator`,
  `voidActivePact` return value, silence for refusals and severance —
  blocked by #36, #15, #19, #20, #33), #38 (client + docs: server-backed
  inbox, `formatSentAt`, read state, ADR-0011 cadence, persist v8, delete
  `notices.ts`, README / CLAUDE.md / backend-setup — blocked by #36, #37,
  #21, #34). README, CLAUDE.md, `schema.ts` and the code are untouched by
  this integration — those issues change them.
- `docs/grill-prompts.md` slice 8 marked ✅ COMPLETED 2026-09-14.

### ADR slug → number map (for the slice 9 grill / integrator)

| Draft slug (as referenced by the slice 9 grill) | ADR |
| --- | --- |
| `draft-8-server-written-notification-events` | ADR-0023 — `docs/adr/0023-server-written-notification-events.md` |
| `draft-8-inbox-is-a-log-not-a-queue` | ADR-0024 — `docs/adr/0024-inbox-is-a-log-not-a-queue.md` |

Next free ADR number after this integration: 0025 (slice 3's drafts, grilled
concurrently, are not yet numbered).
