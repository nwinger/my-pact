# ADR 0015: Email verification gates the social graph, not sign-in

Date: 2026-09-14
Status: accepted
Deferred by ADR-0031: accepted, not scheduled — ships with slice 1 (#22) before the first beta with anyone outside the owner's circle, or on the first real password-reset request.

## Context

Witnesses are found by email (`POST /friends/requests`) and `emailVerified`
has never been read — ADR-0010 left "whether lookup should require a
verified target" to this decision. Today anyone can register someone else's
address, receive the friend requests meant for them, accept, and become that
person's Witness or Keeper — sight into pacts granted to an impostor. The
real owner is locked out too, since `user.email` is unique.

Better Auth's `requireEmailVerification: true` closes this by refusing
sign-in until the address is proven, but it also stops sign-up from signing
in: a new user must handle mail before seeing a single screen. Yet nothing in
the app besides the friends graph needs the proof — every pact requires a
Keeper who is an accepted friend, so a user with no friends can commit
nothing and be committed to nothing.

## Decision

**Identity before contact**, the sibling of consent before binding
(ADR-0006): nobody meets you at an address you haven't proven. Sign-up keeps
auto-signing-in and mails a code; verification gates only the graph:

- An unverified account **cannot send** a friend request —
  `POST /friends/requests` answers 403 `{ code: 'email_unverified' }`.
- An unverified account **cannot be found** — the lookup by email treats it
  as `not_found`, exactly like a deleted account. ADR-0010's honest result
  set is unchanged; its copy widens to stay true: "No verified account has
  that email yet."
- Nothing else checks verification. The effect is transitive: no incoming
  request means no friend, no Keeper, no pact, no proposal.
- No backfill: existing accounts verify by typing a code; their standing
  accepted bonds keep working, because the gate is at the door, not on bonds.
- A verified account never reverts; changing the address proves the new one
  in the same step (slice 3). Any future lookup by handle inherits the same
  verified-target filter.
- A squatted address is reclaimed with *Forgot password*: the code reaches
  the real owner's inbox, and the OTP reset sets the password **and** flips
  `emailVerified`. The reclaimed account can hold nothing but a username.
- Sign-up keeps disclosing registered emails (Better Auth's 422 under this
  config), so ADR-0010's revisit trigger for softening `not_found` stays
  half met — deliberately: auto sign-in is worth more than hiding a fact the
  friends route states anyway.

## Considered options

- **No verification** (status quo). Rejected: the interception attack costs
  nothing and compounds with every user.
- **Hard gate** (`requireEmailVerification`). Rejected: blocks the first
  screen for every new user to protect a surface they cannot reach yet.
- **Gate keeper-naming and proposals as well.** Rejected: redundant with the
  transitive rule and spreads the check over three routes.
- **Cleanup cron for stale unverified accounts.** Rejected: the reset flow
  already returns the address to its owner; no scheduler needed.

## Consequences

- The Friends tab shows a verify card in place of the invite input while
  unverified; the verify modal opens once after registration.
- The profile wire shape carries `emailVerified`.
- Slice 4's enumeration note now also covers "verified existence"; the
  friends route's limiter (see the sessions ADR, ADR-0017) is the mitigation ADR-0010
  asked for.
