# ADR 0017: Bearer sessions on every platform, 90 days sliding; rate limits on both routers

Date: 2026-09-14
Status: accepted
Deferred by ADR-0031: accepted, not scheduled — ships with slice 1 (#22) before the first beta with anyone outside the owner's circle, or on the first real password-reset request.

## Context

Better Auth's defaults are a 7-day session that slides by a day of use
(`updateAge`) — verified in 1.6.17: `getSession` extends `expiresAt` on the
same token, and every domain request runs `getSession`, so "use" is any API
call. For a daily habit app that is the wrong shape: a week away logs you out
exactly when you come back. The bearer token lives in expo-secure-store on
device and in localStorage on web, where it is readable by script; the cookie
alternative only beats XSS with `httpOnly`, which needs the API and the web
app on one first-party domain — the project has neither a domain nor a web
host, and README calls web a preview surface. Rate limiting is already on in
production with sensible built-in rules, but its default memory store is
per-instance on Vercel, so under concurrency it limits nothing — and it runs
only inside Better Auth's router, which is why ADR-0010 assigned
`/api/friends/requests` to this slice "with its own mechanism". The password
minimum is 6 against Better Auth's default 8.

## Decision

- **Sessions last 90 days from last use**: `session.expiresIn` 90 days,
  `updateAge` 1 day. Ninety days is the longest pact, so a session outlives
  any contract that can be drafted. Sessions stay database rows and are
  revoked by password reset (`revokeSessionsOnPasswordReset: true`) and by
  account deletion.
- **Bearer everywhere**, web included. Better Auth's `getSession` already
  accepts cookies, so a later switch on web is client-only; the trigger is
  web becoming a primary surface *and* sharing a first-party domain with the
  API.
- **Any 401 on a token-bearing request signs the client out** — one seam in
  `api.ts` (a registered handler pointing at `useAuth.signOut`), replacing the
  launch-only `fetchMe` check and sitting below the never-throw refreshers.
  Token-less auth calls (a wrong password) are unaffected.
- **Two limiters.** Better Auth's, with `storage: 'database'` (the CLI
  generates its `rateLimit` table; defaults and built-in per-path rules stay;
  production-only, so tests stay deterministic). And a Hono middleware,
  `server/lib/rate-limit.ts`: a fixed window over a hand-written
  `request_limits(key, count, window_start)` table, one atomic
  `INSERT … ON CONFLICT DO UPDATE` per request, keyed per authenticated user,
  always on, answering 429 with `Retry-After`. Mounted on
  `POST /friends/requests` (20 per hour — generous for a person, useless for
  an enumerator) and `POST /users/me/delete` (5 per hour — the password
  check is otherwise an authenticated oracle).
- **Passwords are at least 8 characters**, checked at sign-up and reset only;
  the login screen stops validating length.

## Considered options

- **Keep 7 days / never expire.** Rejected: the first punishes returning
  users; the second lets a lost phone stay signed in forever.
- **Cookies on web.** Rejected for now: cross-site cookies fight Safari ITP
  and there is no shared domain to make them first-party.
- **Redis (`secondary-storage`) or a Vercel WAF rule for limiting.** Rejected
  as required infrastructure; a single WAF rule remains an optional ops
  backstop. **Reusing Better Auth's table for the Hono limiter.** Rejected:
  its lazy cleanup deletes rows older than its own windows.
- **A production-only Hono limiter.** Rejected: a limiter tests cannot see
  is one more untested path.

## Consequences

- Expired sessions are purged only when presented; the sweep of abandoned
  rows (and an optional `request_limits` sweep) rides slice 7's cron family.
- Two limiter tables appear in the schema; `x-forwarded-for` is Better
  Auth's IP source, which Vercel sets; ours needs no IP at all.
- Client copy in register / reset says 8 characters; existing 6-character
  passwords keep signing in.
- ADR-0010's revisit trigger is now half met (limiting exists; sign-up still
  discloses by decision).
