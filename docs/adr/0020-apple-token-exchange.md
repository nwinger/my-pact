# ADR 0020: Exchange the Apple authorization code at sign-in so account deletion can revoke the grant

Date: 2026-09-14
Status: accepted
Deferred by ADR-0031: accepted, not scheduled — ships with slice 2 (#26) after slice 1, before store submission.

## Context

Apple's ID-token sign-in needs no client secret: the server verifies the token against Apple's
public keys. But Apple's account-deletion guidance says apps that support Sign in with Apple
"should use the Sign in with Apple REST API to revoke user tokens", and the revoke endpoint
takes a refresh or access token that only the token-endpoint exchange produces — from an
authorization code that is single-use and valid for five minutes. The exchange requires a
client secret: an ES256 JWT signed with the team's `.p8` key, `exp` at most six months out.
Account deletion itself belongs to slice 1.

## Decision

- The client sends Apple's `authorizationCode` alongside the identity token to
  `POST /api/social/apple` (our Hono route, outside Better Auth's `/api/auth/*` namespace; the ID-token mechanism itself is ADR-0018).
- The route mints a **five-minute** client secret from `APPLE_TEAM_ID`, `APPLE_KEY_ID` and
  `APPLE_PRIVATE_KEY` (base64 `.p8`), exchanges the code with `client_id` = the app bundle
  identifier, then calls `auth.api.signInSocial` with the identity token, the returned refresh
  and access tokens and the first-authorization name, and forwards `set-auth-token`. Better
  Auth stores the tokens on the `account` row.
- An exchange failure fails the sign-in. A misconfigured key must surface at the first dev
  sign-in, not at the first production deletion.
- Slice 1's `deleteUser.beforeDelete` hook calls `/auth/revoke` with the stored refresh token
  when an `apple` account row exists; revocation is best-effort (Apple answers 200 for
  already-invalid tokens).
- No static `APPLE_CLIENT_SECRET` exists anywhere; nothing rotates. The same minting helper
  serves a future web flow.

## Considered options

- **Skip the exchange; sign-in secret-free.** Rejected: the grant could never be revoked for
  anyone who signed in before an exchange existed, and Apple's guidance is the only concrete
  rule deletion has to meet.
- **Store a six-month secret in env and rotate it.** Rejected: a ticking outage for a solo
  developer; minting on demand from the key costs ten lines and never expires.
- **Exchange at deletion time.** Impossible: codes live five minutes.

## Consequences

- The `.p8` private key lives in server env (Vercel) like the auth secret; it is never in the
  repo (`*.p8` is already git-ignored).
- Route tests mock `appleid.apple.com`'s token endpoint; the mint helper is unit-tested against
  Apple's documented claim set.
- Google gets no equivalent: Google does not require revocation on deletion.
