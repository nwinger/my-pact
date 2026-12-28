# ADR 0023: Notifications are server-written events — the writer of a change writes the row in its transaction, user actions notify the counterpart, record events notify both parties, and copy is composed once, server-side

Date: 2026-09-14
Status: accepted
Changed by ADR-0032: more events, and misses go to the Keeper only.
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
