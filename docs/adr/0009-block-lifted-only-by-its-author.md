# ADR 0009: A block records its author, only they can lift it, and lifting returns the pair to strangers

Date: 2026-09-14
Status: accepted
Deferred by ADR-0031: accepted, not scheduled — ships with the slice-4 remainder (#15/#16) alongside slice 1, before strangers can meet.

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
