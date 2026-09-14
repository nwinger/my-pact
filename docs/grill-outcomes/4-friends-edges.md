# Grill outcome — slice 4: Friends — the remaining mock edges on a real slice

Date: 2026-09-14. Self-answered grilling per `docs/grill-outcomes/AGENT-BRIEF.md`:
the interviewer and the owner are the same agent; owner answers follow the
established philosophy (honest darkness over fabricated data, consent before
binding, proportionate to a seven-endpoint app, hand-rolled sync, wipes over
migrations, API-only). Every fact below was verified in code, in the
installed packages, or in library docs; nothing is assumed.

Grounding facts the rounds lean on (all verified):

- `server/routes/friends.ts`: the block route is participant-only with no
  status check and never records *who* blocked; `DELETE /friends/:id` is
  participant-only with no status check, so a blocked party who still holds
  the row id can soft-delete the block away; `GET /friends` drops blocked
  rows for both sides; a request against a pair with a blocked row answers
  `duplicate` (pair index, `friends.test.ts` "block hides the bond…").
- Client: `SEND_FEEDBACK.duplicate` says "You already have a request or
  friendship with them" — false for the blocked side; the friend row's
  "Remove" is one-tap with no sheet; "Awaiting reply" rows have no withdraw
  although the requester can already `DELETE` their own pending row; no
  screen refreshes at launch — `refreshFriends`/`refreshPacts` fire only on
  tab focus, so the Home shelf is the persisted cache until a tab is visited;
  the only `AppState` hook (`_layout.tsx`) runs `runReconcile()`; the tab bar
  (`fab-tab-bar.tsx`) has no badge affordance; the bell badge counts local
  notification rows (`useUnreadCount`).
- Better Auth 1.6.17 (installed): `api/routes/sign-up.mjs` throws 422
  `USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL` for a registered email unless
  `requireEmailVerification` or `autoSignIn: false` is set — `server/auth.ts`
  sets neither, so anonymous sign-up already enumerates. Its rate limiter is
  invoked only from its own router (`api/index.mjs` → `onRequestRateLimit`):
  defaults window 10s / max 100, memory storage, enabled only in production,
  and it never sees `/api/friends/*`.
- react-native-web `AppState` is driven by `visibilitychange` and reports
  `active`/`background`, so a foreground hook fires on web tab switches too.
- Schema: `notification_type` already has `friend_request` and
  `friend_accepted`; no route writes the table. `user.email_verified` exists,
  always false. Migrations run to `0002`. Tests: 107 across 7 files.
- Prior decisions binding here: ADR-0002 (pair index excludes declined and
  soft-deleted rows), ADR-0007 (block severs, remove is housekeeping, "there
  is still no unblock"), ADR-0008 (friends idiom), slice-5 outcome (no
  notification rows; discovery is passive tab-focus refetch "the same
  contract friend requests live with").

## Rounds

### Round 1 — the root frontier

❓ **Q1 — Email enumeration vs honest UX**: `not_found` tells a caller whether an
email has an account. Options: (a) keep it honest; (b) always answer `sent`;
(c) invite links / handles instead of email; (d) neutral "couldn't send"
copy. Note (d) still enumerates (any outcome that differs from `sent` does),
so the real choice is honest vs. lie.

➡️ (a). The endpoint is authenticated; sign-up already discloses the same
fact to anonymous callers (verified in the installed package); (b) fabricates
a request that does not exist and leaves "Awaiting reply" contradicting the
banner; (c) is real infrastructure (token table, deep link, install
attribution) for a problem a friends-of-friends app does not have. Accept the
risk, bound it, and hand rate limiting to slice 1 with the explicit
requirement that its mechanism cover `/api/friends/requests`.

---

❓ **Q2 — Does unblock need to exist, and what authorizes it?** Today a block is
a one-tap dead end for both sides forever. The row does not record who
blocked, so no route could authorize an unblock without a schema change.
Options: (a) no unblock (status quo, per ADR-0007's "still no unblock");
(b) unblock by either participant; (c) record the blocker and make unblock
blocker-only.

➡️ (c). (a) is a product bug — "Decline & block" is a red button in a sheet,
mis-taps happen, and nothing recovers; (b) lets the blocked party lift their
own block. One nullable `blocked_by_id` column is proportionate.

---

❓ **Q3 — Block from the friend row: how?** The server already allows blocking
accepted friends; the UI only reaches block from the decline sheet.
Options: (a) a "Block" button next to "Remove"; (b) "Remove" opens a sheet
with Remove / Remove & block, mirroring the decline sheet; (c) leave it.

➡️ (b). Mirrors the existing sheet exactly, gives remove a confirmation it
currently lacks, and is the one place to say what block does (severance,
ADR-0007). Depends on Q2: a liftable block changes the copy.

---

❓ **Q4 — Discovery cadence until push**: tab-focus refetch only (status quo),
launch + foreground refetch, or polling while open?

➡️ Launch + foreground + tab focus, no polling. The `AppState` hook already
exists for `runReconcile`; adding both refreshes there and after
`adoptIdentity` costs two GETs per open. Polling is chat-app infrastructure;
this app is opened a few times a day and those openings are exactly the
foreground events.

---

❓ **Q5 — What badge, where, counting what?** The prompt's "home badge" is the
bell, which counts unread notifications. Incoming requests are not
notifications (no rows exist). Options: (a) count requests in the bell;
(b) tab-bar badges on Friends (incoming requests) and Pacts (incoming
Proposals); (c) none until slice 8.

➡️ (b). (a) fabricates an unread count out of rows that do not exist —
the same lie slice 5 refused. Tab badges say "something awaits your answer",
are derived from the local cache, and remain true (and distinct) once real
notification rows exist.

---

❓ **Q6 — Which friend events earn notification rows, and who writes them?**
The enum already has `friend_request` and `friend_accepted`. Options:
(a) write both rows in this slice inside the existing transactions;
(b) decide the taxonomy here, slice 8 writes; (c) more events (declined,
removed, blocked).

➡️ (b) with exactly two events: `friend_request` on send (to the Addressee),
`friend_accepted` on accept (to the Requester). Decline, withdraw, remove,
block, unblock write nothing — a refusal or severance is never announced,
mirroring the invisible proposal decline. Rows written now would have no
reader and would pre-empt slice 8's row-shape decision.

---

❓ **Q7 — Does `GET /friends` need pagination?** The response is every live
row touching the caller plus one small profile per counterpart.

➡️ No. A personal graph is bounded by human social limits; 500 friends is
about 100 KB. Decide it explicitly so it stops being asked.

---

❓ **Q8 — What does the blocked side observe?** Today: the bond vanishes
(exactly as after a removal), live contracts between the pair cancel
(Archive rows, ADR-0007 collateral), and a re-request answers `duplicate`
with copy that claims a live friendship. Options: (a) a dedicated `blocked`
result; (b) map the blocked side to `not_found`; (c) keep `duplicate`, fix
the copy to something true in every case.

➡️ (c). (a) tells them outright; (b) is a lie they can see through (they
were friends). Inference is unavoidable — their pacts just got cancelled —
so do not pretend, and do not confirm. Neutral copy: "A request can't be
sent to this person right now."

**Owner answers (round 1):** Q1 — (a), agreed; the honest copy is the
product's only invitation path and the facts make hiding it theater. Q2 —
(c); this is the largest change in the slice and it is justified: an
irreversible one-tap action with no recovery is a bug, not a policy. Q3 —
(b). Q4 — agreed; and note the launch refetch also fixes a real staleness
bug on Home. Q5 — (b); the bell stays honest. Q6 — (b), two events, slice 8
writes. Q7 — no pagination. Q8 — (c), plus: since the client will hold the
blocker's own blocked list (Q2), the *blocker* re-requesting a blocked user
should get a specific hint rather than the neutral line.

### Round 2 — unblocked by round 1

❓ **Q9 — Unblock semantics**: (a) soft-delete the blocked row (pair become
strangers; either may re-request under the ADR-0002 predicate); (b) restore
the previous status (accepted/pending); (c) a new `unblocked` status.

➡️ (a). (b) re-binds a user who never re-consented and contradicts the
severance that already happened; (c) invents a state for no reader. Severed
contracts stay cancelled (ADR-0007: cancellation is irreversible) — unblock
lifts the bar on requesting, nothing more.

---

❓ **Q10 — Re-block and the DELETE hole**: blocking an already-blocked row
today re-runs severance (no-op) and would overwrite `blocked_by_id`, letting
the blocked party steal the block and then lift it. `DELETE` on a blocked
row soft-deletes it — the blocked party can erase a block. What guards?

➡️ Block on a `blocked` row → 409, `blocked_by_id` immutable. `DELETE` on a
`blocked` row → 409 ("lift the block instead"). Unblock is the only way out.
Rows blocked before the column existed have a null author: nobody can lift
them (exactly today's behavior); dev DBs can be reset, and ADR-0004 recorded
that no production data exists.

---

❓ **Q11 — Blocked list: wire shape and screen**: (a) a `blocked` partition in
the `GET /friends` payload, oriented to the blocker; (b) a separate
`GET /friends/blocked`. Surface: Friends screen bottom vs. Settings.

➡️ (a) — one refresh, the friends idiom unchanged; the client normalizer
treats a missing array as empty. Surface: a "Blocked · N" section at the
bottom of the Friends screen, rendered only when N > 0, muted rows with an
"Unblock" pill. Settings has no graph fetch and would need one.

---

❓ **Q12 — The blocker's own `duplicate`**: A blocked B and now requests B's
email — neutral copy is unhelpful for A. Disambiguate client-side?

➡️ Yes, with a pure helper over local state: if a blocked row's counterpart
email matches (case-insensitive) → "You've blocked {name}. Lift the block
below to send a request."; otherwise the neutral line. Unit-tested next to
`normalizeFriends`. No server change.

---

❓ **Q13 — Foreground refetch scope and placement**: friends only, or friends +
pacts? Where?

➡️ Both — the shelf goes stale the same way (a partner accepted elsewhere).
Placement: `_layout.tsx` — in the existing `AppState` listener next to
`runReconcile()`, and in the `fetchMe` effect right after `adoptIdentity`
(the refreshes refuse to write before adoption, so launch must call them
after it). In-flight guards already absorb overlap with tab-focus effects.

---

❓ **Q14 — Badge rendering and sources**: Friends = `usePendingRequests().length`,
Pacts = `useIncomingProposals().length`; a seal-red count pill on the tab
icon, mirroring the bell badge. Outgoing items never count.

➡️ Yes. Both selectors exist and return stable references; no store change.

---

❓ **Q15 — `blockFriend` and the shelf**: after a block, the client refreshes
the graph but the pacts shelf still shows the severed pacts as active until
the next Pacts-tab visit.

➡️ `blockFriend` refreshes both graphs; `unblockFriend` refreshes friends only
(it touches no pact).

---

❓ **Q16 — Withdraw an outgoing request?** The requester can already
`DELETE` their own pending row (participant-only), but "Awaiting reply" rows
offer nothing. Proposals have Withdraw.

➡️ Yes: a "Withdraw" pill on outgoing rows calling `removeFriend` — no server
change, consistent with the proposals section. The addressee simply stops
seeing it on their next refresh; no notification (Q6).

---

❓ **Q17 — Sheet copy** now that block is liftable: the decline sheet says
"Blocking is final — they can never request you again", which is now wrong,
and it never mentions severance.

➡️ Decline sheet: "Declining lets them ask again later. Blocking also voids
every pact between you. You can lift a block later from this screen, but
voided pacts stay voided." Remove sheet: "Removing keeps your pacts with
{name} running — you can add each other again anytime. Blocking voids every
pact between you and stops them from requesting you."

---

❓ **Q18 — `emailVerified` and rate limiting**: should this slice gate lookup
on verified targets, or throttle the send route itself?

➡️ Neither. `email_verified` is always false today — gating would lock
everyone out; slice 1 owns verification and the decision whether lookup
requires a verified target. Throttling needs storage that survives Vercel
instances; slice 1 has to solve that for the auth routes anyway (Better
Auth's default is memory) and the friends route rides the same mechanism.
Recorded as a hard requirement in the hand-off, not silently deferred.

**Owner answers (round 2):** Q9 — (a). Q10 — both guards, and the legacy
null rows stay un-liftable; add a route test for the blocked party trying to
DELETE. Q11 — (a), Friends screen bottom. Q12 — yes, pure and tested.
Q13 — both graphs, in `_layout.tsx`. Q14 — yes. Q15 — yes. Q16 — yes.
Q17 — copy as recommended. Q18 — agreed; neither, with the hand-off.

### Round 3 — the last details

❓ **Q19 — Migration and type details**: column name/FK/CHECK; client
`Friendship` type; persist version.

➡️ `blocked_by_id text` FK → `user.id` on delete cascade (consistent with the
other participant FKs — the row dies with either participant anyway), CHECK
`blocked_by_id IS NULL OR blocked_by_id IN (requester_id, addressee_id)`,
generated as `drizzle/0003_*.sql` and hand-verified (drizzle-kit's CHECK
diffing, as with ADR-0002's index). Client `Friendship` is unchanged — the
wire is pre-oriented (only my blocks arrive), so `status: 'blocked'` rows
with me as requester-side suffice; the existing selectors filter by status
and never see them. No persist bump: old caches merely lack blocked rows
until the next refresh.

---

❓ **Q20 — Test plan**: route tests (real Postgres, friends.test.ts idiom) and
unit tests.

➡️ Route: block stamps `blocked_by_id`; block on a blocked row → 409 and the
author is unchanged; unblock by the blocker → 200, row soft-deleted, a fresh
request from either side → `sent`, a severed pact still `cancelled` for both;
unblock by the blocked party / an outsider / on a null-author row → 403;
unblock on a non-blocked row → 409; `DELETE` on a blocked row by the blocked
party → 409 and the block stands; `GET /friends` shows the row under
`blocked` for the blocker only; 401 without a session. Unit:
`normalizeFriends` with a `blocked` partition (and a missing one); the
duplicate-copy helper. Manual: two accounts on the real stack — block from
the friend row, see the Blocked section, unblock, re-request; tab badges
after a request arrives; foreground refetch on web tab switch.

---

❓ **Q21 — Slice 8 inheritance beyond the two events**: does acting on a
request settle its row? Do badges keep their meaning?

➡️ Accept/decline marks the `friend_request` row read (server-side, slice 8
implements). Bell = unread rows; tab badges = awaiting my answer; both
refresh on the same launch/foreground/tab-focus hooks; no polling; push is
the only future real-time trigger.

---

❓ **Q22 — ADR set**: one omnibus ADR or three?

➡️ Three, each a durable decision later slices cite: block authorship and
unblock semantics (extends ADR-0007); honest lookup with an accepted risk;
friend-event taxonomy and discovery cadence (slice 8/9 contract). Pagination,
withdraw, copy and refresh placement are decisions, not ADRs.

---

❓ **Q23 — Copy and payload that stay**: "Request sent — they'll see it next
time they open My Pact" and counterpart emails in the payload.

➡️ Both stay. The sent copy is now exactly true (launch refetch + badge);
emails are how friends found each other.

---

❓ **Q24 — Sequencing**: does this slice sit on the 5→6→7→8→9 chain?

➡️ No dependency on 6 or 7; it must land before 8 (8 consumes the taxonomy
and cadence). Ship it whenever a small slice fits.

**Owner answers (round 3):** Q19–Q24 — all as recommended. Frontier empty.

## Decisions

1. Witness lookup stays honest: `not_found` and its copy remain; enumeration
   is an accepted, bounded risk (authenticated endpoint; Better Auth sign-up
   already discloses under this config; honest UX). No always-say-sent, no
   invite links, no lookup endpoint.
2. Rate limiting of `/api/friends/requests` belongs to slice 1 and must use a
   mechanism beyond Better Auth's limiter (which covers only `/api/auth/*`,
   memory storage by default). Revisit `not_found` only once sign-up stops
   disclosing *and* rate limiting exists.
3. The friends routes never read `emailVerified`; slice 1 decides gating.
4. `friendships.blocked_by_id` (nullable FK → user, cascade; CHECK participant)
   lands in migration `0003`; the block route stamps it with the caller.
5. Blocking an already-blocked row → 409; `blocked_by_id` is immutable.
6. `DELETE /friends/:id` on a blocked row → 409; a block is lifted only by
   unblock.
7. `POST /friends/:id/unblock`: blocker-only (403 for the blocked party,
   outsiders, and null-author legacy rows), blocked rows only (409); soft-
   deletes the row → the pair are Strangers; either may re-request; contracts
   severed at block time stay cancelled.
8. `GET /friends` gains a `blocked` partition holding only rows the caller
   authored; the blocked side never sees the row.
9. The blocked side observes a removal plus the severance; no `blocked` wire
   result; their re-request answers `duplicate`.
10. `duplicate` client copy becomes neutral ("A request can't be sent to this
    person right now."); a pure helper renders "You've blocked {name}…" when
    the email matches a row in the caller's own blocked list.
11. Block is reachable from the friend row: "Remove" opens a sheet with
    Remove / Remove & block / Never mind (mirrors the decline sheet). Both
    sheets' copy states severance and that a block can be lifted but voided
    pacts stay voided.
12. The blocked list lives at the bottom of the Friends screen, only when
    non-empty, with an Unblock action per row.
13. `blockFriend` refreshes friends and pacts; `unblockFriend` refreshes
    friends.
14. Outgoing requests get a "Withdraw" action (the existing requester-side
    `DELETE`); no notification.
15. Discovery cadence: refresh friends and pacts on launch (after identity
    adoption), on foreground (`AppState` active — `visibilitychange` on web),
    on tab focus, and after mutations. No polling. Push (slice 9) is the only
    future real-time trigger.
16. Tab badges: Friends = incoming requests, Pacts = incoming Proposals —
    "awaiting my answer", from the local cache. The bell badge counts unread
    notification rows only and never counts requests.
17. No notification rows this slice. Slice 8 writes exactly two friend
    events: `friend_request` on send (to the Addressee) and `friend_accepted`
    on accept (to the Requester). Decline, withdraw, remove, block, unblock
    write nothing. Acting on a request marks its `friend_request` row read.
18. `GET /friends` is not paginated.
19. No persist-version bump; the client `Friendship` type is unchanged (the
    wire is pre-oriented).
20. Tests: the route matrix in Q20 over real Postgres; unit tests for the
    normalizer's `blocked` partition and the duplicate-copy helper; manual
    two-account verification of the UI surfaces.
21. Three ADRs: ADR-0009 (block authorship and unblock), ADR-0010 (honest
    witness lookup), ADR-0011 (friend events and discovery cadence).
22. Sequencing: independent of slices 6 and 7; must land before slice 8.
23. Unchanged on purpose: the "Request sent — they'll see it next time they
    open My Pact" copy (now exactly true) and counterpart emails in the
    payload.

## Proposed ADRs

Each is written as `docs/adr/NNNN-<slug>.md`; numbers were assigned by
the integrator (ADR-0009, ADR-0010, ADR-0011).

### docs/adr/0009-block-lifted-only-by-its-author.md

```markdown
# ADR 0009: A block records its author, only they can lift it, and lifting returns the pair to strangers

Date: 2026-09-14
Status: accepted

## Context

A block is a one-tap action — "Decline & block" sits in the incoming-request
sheet — with no way back: the `friendships` row stays live and `blocked`, the
ADR-0002 pair index therefore rejects every future request in *either*
direction, and no unblock route exists. A mis-tap permanently ends the pair.
ADR-0007 deferred unblock with the note that it could never resurrect severed
contracts. Two facts in the code shape the design: the row records who *asked*
(Requester / Addressee) but not who *blocked*, so nothing today can authorize
an unblock; and `DELETE /friends/:id` is participant-only with no status
check, so the blocked party can erase a block by "removing" the row if their
device still holds its id from before the block.

## Decision

- `friendships` gains `blocked_by_id` — a nullable FK to `user` (cascade),
  with a CHECK that it is null or one of the two participants. The block
  mutation stamps it with the caller. It is immutable: blocking an
  already-blocked row is 409, so the blocked party can never overwrite the
  author by re-blocking.
- `POST /friends/:id/unblock` is **blocker-only** (403 for the blocked party,
  outsiders, and rows with no recorded author) and `blocked` rows only (409
  otherwise). It **soft-deletes** the row: the pair become Strangers under the
  ADR-0002 predicate — either may request again, and a fresh live row joins
  the tombstone exactly as after remove. Nothing is restored: the friendship
  is not re-accepted (the other user never re-consented), and contracts
  severed at block time stay cancelled (ADR-0007 — cancellation is
  irreversible).
- `DELETE /friends/:id` refuses blocked rows (409). Lifting a block is only
  ever the unblock route.
- `GET /friends` returns a `blocked` partition holding only rows the caller
  authored. The blocked side never sees the row: to them a block is
  indistinguishable from a removal plus the severance they already observe.
  Re-requesting a pair with a blocked row still answers `duplicate`; the
  client renders it with neutral copy and, for the blocker, an explicit
  "you've blocked them" hint computed from its own blocked list. There is no
  `blocked` wire result.
- Rows blocked before this ADR carry no author and cannot be lifted — they
  behave exactly as today. Local databases can be reset; no production data
  exists (ADR-0004 recorded two dev users).

## Considered options

- **Unblock by either participant** (no author column). Rejected: the blocked
  party lifts their own block.
- **Unblock restores the previous status** (accepted / pending). Rejected:
  consent was severed by the block; re-binding requires a fresh request the
  other user answers.
- **One blocked row per blocker** (index predicate excludes blocked rows).
  Rejected: redesigns the ADR-0002 invariant and the send route for a rare
  edge.
- **A dedicated `blocked` send result.** Rejected: tells the blocked party
  outright; neutral `duplicate` lets them infer without confirming.

## Consequences

- Known limitation: one block per pair is stored. If A blocks B, B cannot
  record their own block until A lifts it and B receives a request to
  decline-and-block. Accepted for now; revisit if it is ever reported.
- Block becomes reachable from the friend row (a Remove / Remove & block
  sheet, mirroring the decline sheet), and the block copy stops saying
  "final" — it says what happens: pacts between you void, the block can be
  lifted later, voided pacts stay voided.
- The blocked list lives at the bottom of the Friends screen, shown only when
  non-empty, each row with an Unblock action.
- The client's `blockFriend` refreshes the pacts shelf as well as the graph:
  severance changes both.
```

### docs/adr/0010-honest-witness-lookup.md

```markdown
# ADR 0010: Witness lookup stays honest about unknown emails; enumeration is an accepted, bounded risk

Date: 2026-09-14
Status: accepted

## Context

`POST /friends/requests` answers `not_found` when no account holds the email,
so any signed-in user can test whether an address is registered. The honest
answer is also the product's only invitation path: "No one with that email
has an account yet" tells the user to invite the friend some other way
(issue #1, story 5). Facts that bound the risk: the endpoint requires a
session; Better Auth 1.6.17's sign-up already answers 422
`USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL` for a registered email under this
app's config (no `requireEmailVerification`, default `autoSignIn`), so the
same fact leaks to *anonymous* callers today; and Better Auth's rate limiter
runs only inside its own handler (`/api/auth/*`, memory storage by default,
enabled only in production) — it never sees the Hono friends routes.

## Decision

Keep the honest result set (`not_found` / `self` / `duplicate` / `sent`) and
its copy. Do not adopt always-say-sent: it would report a request that does
not exist and leave "Awaiting reply" contradicting the banner — fabricated
data of exactly the kind ADR-0004/0006 refuse. Do not build invite links or a
separate lookup endpoint now. Record the enumeration risk as accepted and
bounded: authenticated callers only, information already disclosed at
sign-up, and mitigation by rate limiting — which belongs to the auth-hardening
slice and **must cover `/api/friends/requests` with its own mechanism**, since
Better Auth's cannot.

Revisit trigger: when sign-up stops disclosing (email verification lands)
*and* rate limiting exists, reconsider whether `not_found` should soften.
Until both hold, softening this route alone is theater.

## Consequences

- `duplicate` covers a blocked pair as well as a live bond; its client copy
  becomes neutral (ADR-0009).
- The friends routes never read `emailVerified`; whether lookup should require
  a verified target is the auth slice's decision.
- Counterpart emails stay in the `GET /friends` payload — they are how friends
  found each other.
```

### docs/adr/0011-friend-events-and-discovery-cadence.md

```markdown
# ADR 0011: Two friend events earn notification rows; discovery is passive refetch with actionable badges, never polling

Date: 2026-09-14
Status: accepted

## Context

The friends routes write no notification rows and the client fabricates none
(issue #1 chose honest silence, as slice 5 did for proposals), so an incoming
request is discoverable only by opening the Friends tab: the tab-focus
refetch is the whole delivery mechanism, and at launch the Home tab renders
the persisted cache without any refresh at all. The notifications slice needs
to know which friend events earn rows and what freshness the badges promise;
the push slice needs to know which events are worth a push.

## Decision

- **Rows** (written by the notifications slice, inside the friends
  mutations): `friend_request` to the Addressee when a request is sent;
  `friend_accepted` to the Requester when it is accepted. Nothing for
  decline, withdraw, remove, block or unblock — a refusal or a severance is
  never announced (mirroring the invisible proposal decline). Acting on a
  request (accept or decline) marks its `friend_request` row read.
- **Cadence**: every domain graph refreshes on launch (after identity
  adoption), on foreground (`AppState` → `active`; react-native-web maps this
  to `visibilitychange`), on tab focus, and after mutations — the friends
  idiom (ADR-0008) with two more triggers. No polling. Push (a later slice)
  is the only future real-time trigger; until then "they'll see it next time
  they open My Pact" is the exact promise.
- **Badges**: the tab bar shows counts of items *awaiting my answer* —
  Friends = incoming requests, Pacts = incoming Proposals — derived from the
  local cache, so they are true whenever the cache is. The bell badge counts
  unread notification rows only; it never counts requests. The two are
  different facts and coexist once rows exist.

## Considered options

- **Write the two rows in this slice.** Rejected: no reader exists yet, and
  the row shape (stored title/body vs. type + refs) is the notifications
  slice's design; rows written now would be legacy the moment it decides.
- **Poll the graph while the app is open.** Rejected: infrastructure for a
  chat app; a habit app is opened a few times a day and the foreground
  refetch covers exactly those moments.
- **Count requests in the bell badge.** Rejected: fabricates unread
  notifications out of rows that do not exist.

## Consequences

- The push slice inherits the same two events as push-worthy; block, remove,
  unblock and decline never push.
- The launch refetch also fixes the stale Home shelf: a partner's acceptance
  shows on the next launch, not on the next Pacts-tab visit.
```

## CONTEXT.md additions

Under **Friendship** (new entries, in the glossary's style; do not edit
CONTEXT.md directly):

**Blocker**:
The participant who blocked a friendship. A storage role like Requester /
Addressee: the row records it (`blocked_by_id`) because only the Blocker may
lift the block, and only the Blocker ever sees the blocked row. A block
severs every live contract between the pair (ADR-0007) and bars requests in
both directions. _Avoid_: "blocked friend" for the row's other side — they
are not told; to them it is a removal.

**Unblock**:
The Blocker lifting their block. It soft-deletes the row, so the pair become
Strangers — nothing is restored: the friendship is not re-accepted and the
contracts severed at block time stay cancelled. _Avoid_: "unfriend" (that is
remove) and "restore".

**Strangers**:
Two users with no live friendship row — never bonded, removed, declined, or
unblocked. Either may send a request; the ADR-0002 index sees no row. The
state remove and unblock both return a pair to. _Avoid_: "unfriended" as a
state — it is the transition, Strangers is where it lands.

Optional edit to the **Friendship** entry's status sentence: "…or `blocked`
(which also records its Blocker)."

## PRD draft

**Title:** PRD: friends edges — recorded blocker + unblock, block from the
friend row, actionable tab badges, launch/foreground refetch, honest lookup
(slice 4)

**Body:**

PRD from the 2026-09-14 grilling session on slice 4 (see
`docs/grill-outcomes/4-friends-edges.md` for the full outcome record).
Decisions are recorded durably in the three slice-4 ADRs (block authorship and
unblock; honest witness lookup; friend-event taxonomy and discovery cadence);
domain vocabulary (Blocker, Unblock, Strangers) in `CONTEXT.md`.

### Problem Statement

The friends lifecycle is real and tested, but its edges still behave like a
mock. A block is a one-tap red button with no way back for either user — the
row never records who blocked, so no route could ever authorize lifting it,
and the ADR-0002 pair index then rejects every request between the pair
forever. Worse, the blocked party can erase a block by "removing" the row if
their device still holds its id. Blocking an accepted friend is allowed by
the server but unreachable in the UI; "Remove" is one tap with no
confirmation and no mention that block would void live pacts. The blocked
side, re-requesting, is told they "already have a request or friendship" — a
false statement. An outgoing request cannot be withdrawn from the UI although
the server already permits it. Nothing refreshes at launch, so the Home shelf
is the persisted cache until a tab is visited; an incoming request or
proposal is discoverable only by opening the right tab, with no signal that
anything awaits. And the send route's `not_found` answer keeps being
questioned as an enumeration leak without a recorded decision.

### Solution

Give blocks an author and a way out: the block mutation records the blocker,
refuses to re-block, and `DELETE` refuses blocked rows; a blocker-only unblock
soft-deletes the row so the pair return to strangers, with severed contracts
staying cancelled. The blocker sees their blocked list at the bottom of the
Friends screen; the blocked side sees exactly what a removal looks like and a
neutral, true message if they try again. Block becomes reachable from the
friend row through a Remove / Remove & block sheet whose copy says what
severance means; outgoing requests gain Withdraw. Both domain graphs refresh
on launch and on foreground, and the tab bar shows how many requests and
proposals await the user's answer. The lookup answer stays honest, with the
enumeration risk recorded as accepted and its mitigation assigned to the auth
slice. No notification rows are written; the taxonomy the notifications slice
will implement is fixed here.

### User Stories

1. As a user who blocked someone by mistake, I want to lift the block, so that one mis-tap is not permanent.
2. As a user who blocks someone, I want to be the only one who can lift it, so that the person I blocked cannot undo it.
3. As a user who lifts a block, I want the pair to return to strangers rather than friends, so that nobody is re-bound without asking again.
4. As a user who lifts a block, I want the pacts voided at block time to stay voided, so that a cancelled contract never silently revives.
5. As a user, I want to see whom I have blocked, so that the block is visible and reversible from one place.
6. As a user, I want to block an accepted friend from their row, so that ending contact does not require waiting for them to request me again.
7. As a user removing a friend, I want a confirmation that states what remove and block each do to our pacts, so that I never void contracts by accident.
8. As a blocked user, I want no special signal, so that a block reads like a removal — while the message I get when I try again is at least true.
9. As a blocker who forgot, I want the app to tell me I blocked this person when I try to request them, so that I know to lift the block first.
10. As a requester, I want to withdraw a pending request, so that a stale invitation vanishes.
11. As a user opening the app, I want my friends and pacts refreshed on launch and when I return to the app, so that the Home shelf and my lists are current without visiting each tab.
12. As a user, I want the Friends and Pacts tabs to show how many requests and proposals await my answer, so that I discover them without guessing.
13. As a user, I want the bell badge to keep meaning unread notifications only, so that counts never lie about what exists.
14. As a user inviting a friend, I want to be told honestly when no account holds that email, so that I invite them another way.
15. As a user, I want the shared-pact status on my friend rows to be right after a block, so that severed pacts do not linger as active.

### Implementation Decisions

**Schema (migration `0003`).** `friendships.blocked_by_id text` — nullable
FK → `user.id` on delete cascade — plus CHECK
`blocked_by_id IS NULL OR blocked_by_id IN (requester_id, addressee_id)`.
Hand-verify the generated SQL (drizzle-kit and CHECK/partial diffing, as with
`0001`). Legacy blocked rows keep a null author and stay un-liftable; local
databases may be reset.

**Server routes (`server/routes/friends.ts`).**
- `POST /friends/:id/block`: if `row.status === 'blocked'` → 409 "Already
  blocked."; the transactional flip also sets `blockedById: me.id`. Severance
  is unchanged.
- `POST /friends/:id/unblock` (new): live row or 404; `status !== 'blocked'`
  → 409; `blockedById !== me.id` → 403 (covers the blocked party, outsiders,
  and null-author rows); then `deletedAt = updatedAt = now`. Touches no pact.
- `DELETE /friends/:id`: `status === 'blocked'` → 409 "Lift the block
  instead."
- `GET /friends`: fourth partition `blocked` — rows with `status === 'blocked'`
  and `blockedById === me.id`, same item shape; other blocked rows stay
  dropped.
- `POST /friends/requests`: unchanged (a blocked pair still yields
  `duplicate` via the pre-check and the pair index).

**Typed client (`src/lib/api.ts`, `src/lib/friends.ts`).** `FriendsPayload`
gains `blocked: ApiFriendItem[]` (normalizer tolerates its absence);
`unblockFriendApi(token, id)`; `normalizeFriends` maps blocked items to
`Friendship` rows with `status: 'blocked'`, me requester-side by convention,
and caches the counterpart; a pure `duplicateFeedback(email, friendships,
users, meId)` returns the blocked-by-me line when a blocked row's counterpart
email matches case-insensitively, else the neutral line.

**Store (`src/store/use-store.ts`).** `unblockFriend(id)` → API then
`refreshFriends()`; `blockFriend` → API then both refreshes; new selector
`useBlockedUsers()` (status `blocked`, stable via `useMemo` like the others).
Selectors and persist version unchanged.

**Screens.** Friends: "Remove" opens a sheet (Remove / Remove & block / Never
mind); decline-sheet copy rewritten; "Blocked · N" section at the bottom
(muted rows, "Unblock" pill), hidden when empty; "Withdraw" pill on
"Awaiting reply" rows (`removeFriend`); `duplicate` feedback from the helper.
Tab bar (`fab-tab-bar.tsx`): count pill on Friends (`usePendingRequests().length`)
and Pacts (`useIncomingProposals().length`), seal-red like the bell badge,
hidden at zero. Root layout (`_layout.tsx`): after `adoptIdentity` in the
`fetchMe` effect and in the `AppState` `active` listener, call
`refreshFriends()` and `refreshPacts()` (in-flight guards absorb overlap).
Design tokens only.

**Copy.** Decline sheet: "Declining lets them ask again later. Blocking also
voids every pact between you. You can lift a block later from this screen,
but voided pacts stay voided." Remove sheet: "Removing keeps your pacts with
{name} running — you can add each other again anytime. Blocking voids every
pact between you and stops them from requesting you." Duplicate: "A request
can't be sent to this person right now." Blocked-by-me: "You've blocked
{name}. Lift the block below to send a request."

**Notifications: none.** Rows for `friend_request` (send → Addressee) and
`friend_accepted` (accept → Requester) are the notifications slice's to
write; no other friend event ever earns a row.

### Testing Decisions

A good test exercises external behavior at a seam: invoke the route, assert
status and shape, then assert a later read reflects the transition.

- **Route tests over real local Postgres** (`server/routes/friends.test.ts`
  idiom): block stamps the author; block on a blocked row → 409 with the
  author unchanged; unblock by the blocker → 200, row soft-deleted, a fresh
  request from either side → `sent`, a pact severed at block time still
  `cancelled` on both shelves; unblock by the blocked party, an outsider, or
  on a null-author row → 403; unblock on a non-blocked row → 409; `DELETE` on
  a blocked row by the blocked party → 409 and the block stands; `GET /friends`
  lists the row under `blocked` for the blocker only, never for the blocked
  side; 401 for unblock without a session.
- **Pure unit tests** (`src/lib/friends.test.ts`): `normalizeFriends` with a
  `blocked` partition and with the key absent; `duplicateFeedback` for a
  blocked match, a case variant, and no match.
- **Manual two-account verification** on the real stack: block from the
  friend row, Blocked section, unblock, re-request both ways; withdraw an
  outgoing request; badges after a request/proposal arrives; foreground
  refetch on a web tab switch.

### Acceptance criteria

- [ ] Migration `0003` adds `blocked_by_id` (FK, CHECK) with hand-verified SQL; the table is otherwise untouched
- [ ] Block records the caller; blocking a blocked row → 409 and the author is unchanged
- [ ] `DELETE` on a blocked row → 409; the block stands
- [ ] `POST /friends/:id/unblock`: blocker-only (403 otherwise), blocked rows only (409), soft-deletes; both sides can request afresh; severed pacts stay cancelled; 401 anonymous
- [ ] `GET /friends` carries `blocked` for the blocker only
- [ ] Client: `unblockFriendApi`, `blocked` in the payload/normalizer, `unblockFriend`, `useBlockedUsers`, `duplicateFeedback`; `blockFriend` refreshes pacts too; selectors stay stable; no persist bump
- [ ] Friends screen: Remove sheet with Remove & block; rewritten decline copy; Blocked section with Unblock; Withdraw on outgoing rows; neutral/blocked-by-me duplicate copy
- [ ] Tab badges for incoming requests and incoming proposals; the bell badge is unchanged
- [ ] Launch (post-adoption) and foreground refresh of friends and pacts
- [ ] `not_found` copy unchanged; no notification rows written
- [ ] Route + unit tests above pass; `npx tsc --noEmit`, `npx expo lint`, `npm test` green

### Suggested sub-issues

1. **Server: blocker authorship, unblock, DELETE guard, `blocked` partition** — schema/migration, the three route changes plus the new route, the route-test matrix.
2. **Client: blocked list + unblock, Remove/Remove & block sheet, withdraw, honest duplicate copy** — api/normalizer/store/screen, unit tests, sheet copy.
3. **Discovery: launch/foreground refetch and actionable tab badges** — `_layout.tsx` hooks, `fab-tab-bar.tsx` badges; manual verification on web and native.

### Out of Scope

- Notification rows and the inbox (slice 8 writes `friend_request` /
  `friend_accepted`); push (slice 9).
- Rate limiting of `/friends/requests`, email verification, handles or
  invite links (slice 1 / slice 3).
- A second blocked row per pair (both users blocking each other); pagination
  of `GET /friends`; re-proposal or re-request throttling.

### Further Notes

- The blocked side is deliberately told nothing new; the neutral `duplicate`
  copy is true for a live bond and for a block alike.
- Use the CONTEXT.md vocabulary: Blocker, Unblock, Strangers, Incoming /
  Outgoing request, Witness.
- ADR-0007's "there is still no unblock" is superseded by
  ADR-0009; ADR-0002's predicate is what makes
  soft-delete the right unblock.

## Outcome paragraph

**Outcome:** grilled to twenty-three decisions; ADR-0009/0010/0011 record
the durable ones (block authorship and unblock; honest witness lookup;
friend events and discovery cadence), CONTEXT.md gains Blocker, Unblock and
Strangers, and the PRD carries the spec. Blocking gets an author:
`blocked_by_id` lands in migration 0003, the block route stamps it and refuses
to re-block, `DELETE` refuses blocked rows (closing a hole where the blocked
party could erase a block), `GET /friends` grows a `blocked` partition only
the blocker sees, and blocker-only `/unblock` soft-deletes the row so the pair
return to strangers under the ADR-0002 index — severed contracts stay
cancelled (ADR-0007 extended). Block becomes reachable from the friend row
through a Remove / Remove & block sheet; outgoing requests gain Withdraw; the
blocked side observes exactly a removal, and `duplicate` gets neutral copy
with a "you've blocked them" hint for the blocker. Enumeration is accepted,
not hidden: `not_found` stays because the endpoint is authenticated, Better
Auth 1.6's sign-up already answers 422 for an existing email, and
always-say-sent would fabricate a request that never existed; slice 1 must
rate-limit `/friends/requests` itself (Better Auth's limiter never sees Hono
routes). Discovery stays passive but gets a pulse: launch and foreground
refetch of both graphs, actionable tab badges (Friends = incoming requests,
Pacts = incoming proposals), no polling; the bell stays unread notifications.
No notification rows; slice 8 inherits the taxonomy — `friend_request` on
send, `friend_accepted` on accept, nothing for decline, withdraw, remove,
block or unblock. No pagination.

## Hand-offs

- **Slice 8 (notifications)** — friend events that earn rows: exactly two.
  `friend_request` → the Addressee, written inside the send transaction
  (`friendId` = requester); `friend_accepted` → the Requester, written inside
  the accept mutation (`friendId` = addressee). Decline, withdraw, remove,
  block, unblock write nothing, ever. Accept/decline marks the request's
  `friend_request` row read server-side. The enum already holds both types —
  no enum change for friends. Badge semantics: bell = unread rows only; tab
  badges = items awaiting my answer (requests, proposals) from the local
  cache; both coexist. Cadence: unread count refreshes on the same launch /
  foreground / tab-focus / post-mutation hooks that now refresh friends and
  pacts — no polling; do not add one. The row-shape question (stored
  title/body vs. type + refs) is entirely slice 8's; nothing was pre-written.
- **Slice 9 (push)** — push-worthy friend events are the same two; never
  push a block, remove, unblock or decline. Push is the only real-time
  trigger the product will ever have; the passive cadence is the promise
  until then.
- **Slice 1 (auth hardening)** — rate limiting must cover
  `/api/friends/requests` with a mechanism beyond Better Auth's limiter
  (which runs only inside `/api/auth/*`, defaults to memory storage — not
  instance-safe on Vercel — and is disabled outside production). Sign-up
  currently discloses registered emails (422) under this config; if
  `requireEmailVerification` lands, sign-up stops disclosing and the revisit
  trigger for `not_found` is half met. Whether lookup should require a
  verified target is slice 1's decision; the friends routes read no
  `emailVerified`. Account deletion: blocked rows cascade with either
  participant's FK — nothing extra.
- **Slice 3 (profile)** — if usernames become handles, lookup-by-handle would
  sit beside lookup-by-email with the same honest result set; the neutral
  `duplicate` copy must not regress to naming the relationship.
- **Slices 6/7** — no dependency. Note only that `blockFriend` now refreshes
  the shelf after severance, so the cron never needs to "notify" a client of
  a block-driven cancel.

## Integrated

Integrated 2026-09-14.

- ADRs: ADR-0009 (`docs/adr/0009-block-lifted-only-by-its-author.md`),
  ADR-0010 (`docs/adr/0010-honest-witness-lookup.md`),
  ADR-0011 (`docs/adr/0011-friend-events-and-discovery-cadence.md`).
  ADR-0007 carries a one-line "extended by ADR-0009" note.
- CONTEXT.md: Blocker, Unblock, Strangers added under Friendship; the
  Friendship status sentence notes that `blocked` records its Blocker.
- GitHub issues (all `ready-for-agent`): PRD #14; sub-issues #15 (server:
  blocker authorship, unblock, DELETE guard, `blocked` partition), #16
  (client: blocked list + unblock, Remove / Remove & block sheet, withdraw,
  honest duplicate copy — blocked by #15), #17 (discovery: launch/foreground
  refetch + tab badges — independent).
- `docs/grill-prompts.md` slice 4 marked ✅ COMPLETED 2026-09-14.
