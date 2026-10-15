# ADR 0010: Witness lookup stays honest about unknown emails; enumeration is an accepted, bounded risk

Date: 2026-09-14
Status: accepted
Deferred by ADR-0031: accepted, not scheduled — the lookup already behaves this way; the limiter it assigns to slice 1 (#23) and the duplicate copy (#16) ship when those do.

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
