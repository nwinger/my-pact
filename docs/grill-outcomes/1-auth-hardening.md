# Grill outcome — slice 1: email+password auth, hardening the one real slice

Date: 2026-09-14. Self-answered grilling per `AGENT-BRIEF.md`: the interviewer
and the owner are the same agent; every fact below was read from code, the
installed `better-auth@1.6.17` source, or vendor docs (cited inline). Binding
prior decisions: the slice 5 and 10 outcomes, ADR-0001…0013, and the
integrated slice 4 (`4-friends-edges.md`) and slice 6 (`6-check-ins.md`)
outcomes — ADR-0010 in particular assigns two things to this slice: rate
limiting `/api/friends/requests` with a mechanism beyond Better Auth's, and
deciding whether witness lookup requires a verified target.

Grounding facts that drove the tree (all verified):

- Better Auth 1.6.17 session defaults: `expiresIn` 7 days, `updateAge` 1 day,
  `freshAge` 1 day (`dist/context/create-context.mjs`). `getSession` slides
  `expiresAt` once per `updateAge` on the *same* token — no rotation; the
  bearer plugin's after-hook re-emits `set-auth-token` with that same token.
  `server/app.ts` runs `getSession` on every domain request, so "use" means
  any API call.
- Rate limiting: `enabled` defaults to `NODE_ENV === 'production'`, window
  10s / max 100, built-in rules `/sign-in*`, `/sign-up*`, `/change-password*`,
  `/change-email*` → 3 per 10s and the OTP/reset senders → 3 per 60s
  (`dist/api/rate-limiter/index.mjs`). `storage` defaults to `"memory"`,
  which is per-instance on Vercel. It runs only inside Better Auth's own
  router — never for `/api/friends/*` or `/api/users/*` (ADR-0010). IP comes
  from `x-forwarded-for`.
- `minPasswordLength` defaults to 8; ours is set to 6. Length is checked only
  at sign-up / set / reset.
- `emailOTP` plugin (installed, unused): 6 digits, 300s, 3 attempts then
  `TOO_MANY_ATTEMPTS` kills the code, `resendStrategy: 'rotate'`,
  `storeOTP: 'plain'` (row value `code:attempts`, identifier
  `${type}-otp-${email}`). Endpoints: `/email-otp/send-verification-otp`,
  `/verify-email` (flips `emailVerified`, no session required),
  `/request-password-reset` + `/reset-password` (flips `emailVerified`, honours
  `revokeSessionsOnPasswordReset`), `/request-email-change` + `/change-email`
  (code to the new address; `changeEmail.verifyCurrentEmail` demands a code to
  the current one first). Unknown emails get a silent `{ success: true }`.
  The plugin's sign-up hook fires only when `sendVerificationOnSignUp` is on
  **and** `overrideDefaultEmailVerification` is off.
- `requireEmailVerification: true` makes sign-in throw `EMAIL_NOT_VERIFIED`
  and sign-up skip auto sign-in **and** stop disclosing duplicates; under our
  config sign-up keeps answering 422 for a registered email (ADR-0010's
  "sign-up already discloses" fact, `dist/api/routes/sign-up.mjs`).
- `/delete-user` is a hard delete (`internalAdapter.deleteUser`), and every
  user FK in `drizzle/0000` cascades — `pacts.keeper_user_id` included, and
  slice 4's coming `friendships.blocked_by_id` too. `auth.$context`
  (`dist/auth/base.mjs`) exposes `password.verify`.
- Expired `verification` rows are purged lazily on every lookup; rate-limit
  rows likewise; expired *sessions* are deleted only when presented.
- Slice 6 (ADR-0012/0013): the ledger is server-authoritative, `GET /pacts`
  carries it for every *listed* pact, and `POST /pacts/sweep` runs over the
  caller's *active created* pacts; `check_ins.deleted_at` is unused by
  decision.
- Resend free tier: 3,000 mails/month, 100/day, 3 domains; a verified sending
  domain is required for production (`onboarding@resend.dev` is test-only).
- Vercel WAF rate limiting exists on Hobby: 1 rule per project, IP/JA4 keys,
  10s–10min windows.
- Client: `useAuth` persists `{ signedIn, email, provider, token }` in
  expo-secure-store (AsyncStorage → localStorage on web, where SecureStore
  is an empty module); `_layout.tsx` signs out on a launch-time `fetchMe` 401
  only; `signOut` revokes best-effort then `resetLocal()`; the refreshers
  (`refreshFriends`, `refreshPacts`) swallow errors by design.
- Test harness: `app.request()` + `vi.spyOn(auth.api, 'getSession')`,
  tracked FK-safe cleanup, serial files, `NODE_ENV=test` (so `env.dev` is
  true and Better Auth's limiter is off).

## Rounds

### Round 1 — the root frontier

❓ **Q1** - **Sequencing**: is this slice worth doing before check-ins (6) and
the cron (7)? (a) now; (b) after the domain chain; (c) split — deletion and
verification now, reset later.

➡️ (a). Two facts make it independent of the chain and urgent: App Store
guideline 5.1.1(v) requires in-app account deletion for any app with account
creation (a submission blocker regardless of pacts), and every friendship made
before verification exists is a possible interception — the risk compounds
with users. Nothing here touches the pacts/check-ins schema; the only domain
code reused is `server/lib/severance.ts`.

---

❓ **Q2** - **Transport — links or codes?**: the loose plan says "enable
forgetPassword + email verification", and Better Auth's core flows are
link-based: the mail carries `${API}/api/auth/reset-password/<token>?callbackURL=…`
(or `verify-email?token=…`) and the API redirects to the `callbackURL`. On
native that is a custom-scheme (`mypact://`) redirect out of a browser (iOS
confirm dialog, dead if the mail is opened on a laptop, nothing to open in
Expo Go), or universal links (a hosted AASA file, a dev build, and a web
domain the project doesn't have). The web build has no host either. The
alternative is the installed `emailOTP` plugin: a 6-digit code typed into the
app, same screens on iOS/Android/web/Expo Go, nothing hosted.

➡️ Codes. Push back on the plan: no deep links, no callback URLs, no landing
pages anywhere in this slice.

---

❓ **Q3** - **Email provider**: Resend (3,000/mo free, one POST via the
`resend` SDK, Vercel Marketplace integration) vs Postmark (100/mo free), SES
(cheap, setup-heavy), Brevo. All need a verified sending domain in
production.

➡️ Resend, plain-text mail, no template library. The one human prerequisite:
a domain the owner controls with SPF/DKIM records.

---

❓ **Q4** - **Verification policy**: (a) none — the column stays unused;
(b) hard gate — `requireEmailVerification: true`, so sign-in is refused and
sign-up no longer signs in, meaning a fresh user must handle mail before the
first screen; (c) soft gate — sign-in stays open, but the *graph* is gated: an
unverified account cannot send requests and is invisible to lookup-by-email.
The interception attack is exactly "be findable at an address you don't
own", and everything else in the app is downstream of friendship (a pact
needs a keeper who is an accepted friend). ADR-0010 explicitly leaves
"whether lookup should require a verified target" to this slice.

➡️ (c). The gate lives at the graph's door — one place, `POST /friends/requests`
— and nowhere else.

---

❓ **Q5** - **Session lifetime**: default 7 days sliding daily. (a) keep;
(b) 30 days; (c) 90 days sliding; (d) never expire.

➡️ (c). A week's lapse must not log a habit app out at the moment someone
returns; 90 days is the longest pact, so a session outlives any contract you
can draft. Sessions are DB rows, revocable on reset and deletion.

---

❓ **Q6** - **Web token storage**: localStorage-backed bearer (XSS-readable) vs
cookies on web. Cookies only beat XSS with `httpOnly`, which needs the API and
the web app same-site (a first-party domain the project lacks) or
`SameSite=None` cross-site cookies (Safari ITP). Better Auth already reads
cookies in `getSession`, so switching later is client-only. README calls web
a preview surface.

➡️ Keep bearer everywhere. Revisit only when web becomes a real surface *and*
shares a first-party domain with the API.

---

❓ **Q7** - **Account deletion — hard delete or anonymize?**: every user FK
cascades, including `pacts.keeper_user_id`: a hard delete erases *other
people's* contracts — every pact the deleted user witnessed, completed ones
included, plus their check-ins (the Ledger ADR-0012 just made
server-authoritative). That contradicts "seals and history survive"
(ADR-0007) and the completed-twin guard (ADR-0006). Better Auth's
`/delete-user` is a hard delete. (a) hard delete + keeper FK `set null`
(a nullable keeper is the "unwitnessed pact" state ADR-0007 rejected);
(b) our own endpoint: anonymize the user row, delete auth rows, sever
contracts, keep witnessed history.

➡️ (b), under one rule: *your contracts leave with you; contracts you
witnessed stay with their creators.*

---

❓ **Q8** - **Rate limiting — two routers**: Better Auth's limiter is already
on in production with sane built-in rules, but memory storage makes it
per-instance on Vercel — effectively nothing under concurrency; and it never
sees Hono routes, which is why ADR-0010 assigns `/api/friends/requests` to
this slice "with its own mechanism". For Better Auth: `storage: 'database'`
(a `rateLimit` table from the CLI) vs `secondary-storage` (Redis, new infra)
vs a Vercel WAF rule (Hobby allows one, per IP). For the Hono routes: reuse
Better Auth's table (its cleanup would delete our rows), a package with a
memory store (same serverless problem), or a ~30-line fixed-window limiter
over one hand-written table, keyed per *authenticated user* — the routes
are session-guarded, so a user key beats an IP key.

➡️ Both: `rateLimit: { storage: 'database' }` for Better Auth, defaults
otherwise; and `server/lib/rate-limit.ts` — a Hono middleware over a
`request_limits(key, count, window_start)` table, one atomic upsert per
request — applied to `POST /friends/requests` at 20 per user per hour
(429 + `Retry-After`). Always on, so tests assert it. A single WAF rule stays
an optional ops backstop, not code.

---

❓ **Q9** - **Password minimum**: ours is 6, Better Auth's default 8; only
sign-up/set/reset check it, so existing passwords keep working.

➡️ Raise to 8, no composition rules; the login screen stops checking length
(it could only ever reject a valid old password).

**Owner answers (round 1)**

- Q1: (a). Do it now; state explicitly that no pacts/check-ins table changes.
- Q2: Codes. Every link flow needs a hosted page or a dev build and we have
  neither — and the "deep link back into the app" probe dissolves entirely.
- Q3: Resend, plain text. I own no domain for the app yet: record it as the
  single human prerequisite; production mail is impossible until DNS is set,
  so the slice is "done" locally first and on Vercel once the domain exists.
- Q4: (c), and name the rule: consent before binding (ADR-0006) gets a
  sibling — *identity before contact*. Nobody meets you at an address you
  haven't proven.
- Q5: (c). Not (d): a stolen phone should stop working eventually without me
  doing anything. 90 days, daily slide.
- Q6: Keep bearer. Two secondary hardenings I do want: any 401 on a
  token-bearing request signs out (today only the launch `fetchMe` does), and
  reset/deletion revoke every session.
- Q7: (b). And that is why this can't wait — 5.1.1(v).
- Q8: Both, as recommended. Twenty an hour is generous for a person and
  useless for an enumerator; no Redis for a seven-endpoint app. The WAF rule
  I'll click if abuse shows up.
- Q9: 8.

### Round 2 — mechanics unlocked by Q2, Q4, Q7 and Q8

❓ **Q10** - **Which Better Auth wiring sends the sign-up code?**: the plugin's
sign-up hook fires only with `sendVerificationOnSignUp: true` and
`overrideDefaultEmailVerification` off; with the override on you'd enable core
`emailVerification.sendOnSignUp` instead.

➡️ `emailOTP({ sendVerificationOnSignUp: true })`, no override,
`requireEmailVerification` stays false. The core link endpoints stay
unconfigured and unused.

---

❓ **Q11** - **Code parameters**: defaults are 6 digits, 300s, 3 attempts,
rotate-on-resend, plain storage.

➡️ 6 digits, **10 minutes** (mail latency plus phone typing), 3 attempts,
rotate, plain — rows live minutes and tests read them.

---

❓ **Q12** - **Exact gate semantics**: which calls does verification block, and
what does ADR-0010's honest result set become?

➡️ Exactly two checks, both inside `POST /friends/requests`: sender
unverified → 403 `{ error, code: 'email_unverified' }`; target unverified (or
tombstoned) → `not_found`. The result set is unchanged (ADR-0010); only its
meaning widens, so the copy must widen with it to stay true: "No verified
account has that email yet." Nothing on accept/decline/pacts: an unverified
account can have no incoming request, hence no friend, hence no keeper — the
gate is transitive. No backfill for the existing accounts: nobody verified
them, marking them verified would be fabricated data; their existing accepted
bonds keep working because the gate is at the door, not on standing bonds. A
verified account never reverts (email change proves the new address in the
same step — slice 3).

---

❓ **Q13** - **The squatter**: an unverified account holding someone else's
address blocks the real owner (`user.email` is unique). (a) a cleanup cron for
stale unverified accounts (slice 7 territory); (b) a bespoke reclaim flow;
(c) nothing new — the owner taps *Forgot password*, the code lands in *their*
inbox, and `reset-password` sets a new password **and** flips `emailVerified`
(source-verified). Because unverified accounts can't enter the graph, the
reclaimed account is empty but for a username, editable in settings.

➡️ (c). The reset flow is the reclaim flow; zero new code.

---

❓ **Q14** - **Deletion confirmation**: password re-entry (Better Auth's own
idiom: verify against the credential account) vs fresh session (`freshAge`,
1 day) vs an emailed code. A password check on a Hono route is an
authenticated oracle Better Auth's limiter never sees — but Q8's middleware
does.

➡️ Password, typed into a confirm sheet, verified with
`(await auth.$context).password.verify({ hash, password })` — the same check
Better Auth runs — behind the Q8 limiter at 5 attempts per user per hour.
OAuth accounts (slice 2) have no password: hand off "fresh session or emailed
code".

---

❓ **Q15** - **Exact deletion cascade** for `POST /users/me/delete { password }`,
one transaction:

➡️ (1) `severPactsInvolving(tx, me)` — a sibling of `severPactsBetween`: every
pending proposal where I am creator or keeper declines; every active pact
where I am creator or keeper cancels through `voidActivePact` (twins cascade,
completed twins stand). (2) Soft-delete every pact I *created*, all statuses —
my contracts leave with me; my check-ins stay attached to them, invisible,
id-keyed, no PII (`check_ins.deleted_at` stays unused, per ADR-0012). (3)
Soft-delete every friendship touching me, any status — including blocked rows
in either direction once slice 4's `blocked_by_id` lands: a block on a
departed user has nothing left to protect, and lifting one is exactly a
soft-delete (ADR-0009). (4) Hard-delete my notification rows, sessions,
credential/OAuth accounts, and verification rows carrying my email.
(5) Anonymize the user row: `email = deleted-<id>@mypact.invalid`,
`name = 'deleted'`, `emailVerified = false`, `image = null`, defaults for
timezone / notificationTime / tintIndex, `deletedAt = now`. Pacts I merely
*kept* stay with their creators — Ledger included — with the keeper rendered
as a tombstone; `profile()` blanks the email for tombstones; lookups exclude
`deletedAt IS NOT NULL`. The Sweep never meets a departed user: their own
pacts are cancelled and soft-deleted, so neither the device trigger nor the
cron (ADR-0013, "active created pacts") has anything to record. The original
address is free again — re-registering makes a new, empty account.

---

❓ **Q16** - **`deletedAt` on `user`**: the table is CLI-generated
(`npm run auth:schema`); hand edits die on regeneration.

➡️ Declare it as a Better Auth additional field (`deletedAt: { type: 'date',
required: false, input: false, returned: false }`) so regeneration keeps it,
then `db:generate`.

---

❓ **Q17** - **Sessions on reset/deletion, and the client's 401 seam**:

➡️ `revokeSessionsOnPasswordReset: true` (the OTP reset route honours it);
deletion deletes session rows in-transaction. Client: one seam in `api.ts` —
a 401 on any request that carried a token invokes a registered
unauthorized-handler that `use-auth` points at `signOut` (no import cycle);
token-less auth calls (wrong password on sign-in) are untouched. The seam sits
*below* the never-throw refreshers, so slice 4's launch/foreground refetches
(#17) surface a dead token as a clean sign-out.

---

❓ **Q18** - **Dev and test transport**: `server/env.ts` has the
`required(name, devFallback)` idiom; vitest runs `NODE_ENV=test`.

➡️ `server/lib/mailer.ts` with one `sendMail({ to, subject, text })`:
production → Resend (`RESEND_API_KEY`, `EMAIL_FROM` required, fail-fast like
`DATABASE_URL`); otherwise → log to the API console and push onto an exported
in-memory `outbox` that tests read. The CLAUDE.md throwaway-account loop
becomes: register, read the code in the `npm run api` terminal, type it.

---

❓ **Q19** - **Mail copy**:

➡️ Three plain-text mails in the app's voice; the subject carries the code
("Your My Pact code: 123456"); the body states the purpose, the ten-minute
expiry, and "ignore this if it wasn't you". No HTML.

---

❓ **Q20** - **The Hono limiter's shape**: table, statement, key, behaviour.

➡️ `request_limits(key text primary key, count integer, window_start
timestamptz)`, hand-written in `schema.ts` like the domain tables. One
statement per request: `INSERT … ON CONFLICT (key) DO UPDATE SET count =
CASE WHEN window_start < now() - window THEN 1 ELSE count + 1 END,
window_start = CASE … END RETURNING count, window_start` — atomic under
concurrency, no read-then-write. Key `${name}:${userId}`; over the max → 429
`{ error }` with `Retry-After`. Middleware `rateLimit({ name, max,
windowSeconds })` mounted per route after the global session middleware.
Rows are bounded by users × routes; no cleanup needed (an optional
`window_start < now() - 1 day` sweep can ride slice 7's cron).

**Owner answers (round 2)**

- Q10: Yes.
- Q11: As recommended.
- Q12: Yes — one place, one rule, and the copy follows the truth (that is
  ADR-0010's whole point). The two existing accounts are mine; they will
  type a code.
- Q13: (c). Nice.
- Q14: Password, behind the limiter. The oracle wart is gone for the price of
  one `use()`.
- Q15: Yes. Cancelled-then-soft-deleted is fine; status stops mattering once
  deleted. `.invalid` is RFC 2606-reserved, so mail can never route there.
  Slice 4's hand-off assumed blocked rows would *cascade* on deletion; with
  anonymization there is no cascade, so the soft-delete step covers them.
- Q16: Yes.
- Q17: Yes.
- Q18: Yes. No SMTP, no Mailpit container.
- Q19: Yes.
- Q20: Yes. Always on — a limiter that only exists in production is one more
  thing tests can't see.

### Round 3 — client surfaces, schema, tests, docs

❓ **Q21** - **Routes and screens**:

➡️ Signed-out stack: `forgot-password` — step 1 email →
`request-password-reset`; step 2 code + new password → `reset-password`, then
the client signs in with the new password so the user lands inside. Login
gains a "Forgot your password?" link. Signed-in stack: a `verify-email` modal
(shows the address, a 6-digit input with `textContentType="oneTimeCode"`,
Resend, Later). It opens once right after registration (an in-memory one-shot
flag on the auth store consumed by `index`), and from the Friends tab, where —
while unverified — a "Verify your email to invite witnesses" card replaces the
invite input (one state, not an enabled input that fails). Success → `fetchMe`
→ `adoptIdentity` → close.

---

❓ **Q22** - **Deletion UI now or slice 3?**

➡️ Now: an endpoint without a button isn't a feature, and Apple reviews the
UI. A "Delete my account" entry in the existing Danger zone opens a confirm
sheet (password + explicit consequence copy). Slice 3 may re-home it.

---

❓ **Q23** - **Profile wire shape and persistence**:

➡️ `profile()` / `ApiProfile` / `User` gain `emailVerified: boolean`. No
persist-version bump (whatever version slice 6's v7 leaves current): the
field is re-adopted from the server at every launch (`fetchMe`), and a missing
boolean reads falsy for one launch at most.

---

❓ **Q24** - **Schema / migration list**:

➡️ One migration (number assigned at implementation time — slice 4's
`blocked_by_id` and slice 6's check-in work are queued ahead): `user.deleted_at`
(via `auth:schema`), the `rateLimit` model's table (generated once
`rateLimit.storage = 'database'` is set), and `request_limits`. Nothing on
pacts/check-ins/friendships. No data backfill.

---

❓ **Q25** - **Tests** (real Postgres; Better Auth's limiter off outside
production, ours always on):

➡️ New `server/routes/auth.test.ts` driving Better Auth's real handler (no
session mock — sign-up returns `set-auth-token`): sign-up mails a code (the
outbox) and stores it; three wrong codes kill it; the right code makes
`GET /users/me` report `emailVerified: true`; `request-password-reset` for an
unknown email is 200 with no row and no mail; reset → old password fails, new
works, the pre-reset token is 401. `friends.test.ts`: unverified sender → 403
`email_unverified`; unverified target → `not_found`; tombstone target →
`not_found`; the 21st request in an hour → 429 with `Retry-After`, and a
window aged past its start (via SQL) resets. `users.test.ts`: delete with the
wrong password → 400, and the 6th wrong attempt in an hour → 429; success →
the token is 401, the friend's `GET /friends` no longer lists the pair, the
friend's active pact kept by the deleted user is `cancelled` with counterpart
`username: 'deleted'` and a blank email, the deleted user's own pacts vanish
from the friend's list, a completed kept pact stands with its Ledger, and
re-registering the same address succeeds. `server/lib/rate-limit.test.ts`
covers the upsert's window arithmetic directly. The OTP screens are verified
manually per CLAUDE.md.

---

❓ **Q26** - **Docs and env**:

➡️ `.env.example` gains `RESEND_API_KEY`, `EMAIL_FROM`; `docs/backend-setup.md`
gains "Email transport" (Resend key, the domain DNS checklist as the human
step, the dev console loop) and updates "How auth works" (codes, 90-day
sessions, deletion, 8-character minimum, the two limiters); README's auth
bullet; CLAUDE.md's verification loop notes reading the code from the API log.

---

❓ **Q27** - **Sub-issue split and coordination**: slice 4's #15 edits
`server/routes/friends.ts` and PRD #14 says `POST /requests` is "unchanged"
there.

➡️ Three: (1) mailer + OTP plugin + verification gate + verify-email screen +
session/limiter/password config; (2) password reset screens (small, depends
on 1); (3) account deletion endpoint + tests + Danger-zone sheet. Sub-issue 1
lands after #15 or rebases over it — its friends change is one `use()` and
two predicates in `POST /requests`; #14's "unchanged" is slice 4's own
acceptance criterion, not a freeze.

**Owner answers (round 3)**

- Q21: Yes. The register screen's footnote gains one sentence about the code.
- Q22: Now. Slice 3 owns the settings layout, not the existence.
- Q23: Agreed — a wipe for a boolean would be silly.
- Q24: Yes.
- Q25: Yes; the auth test file is also the first test that exercises Better
  Auth end to end — worth having on its own.
- Q26: Yes.
- Q27: Three as listed; (2) is tiny but independently verifiable. Sequence
  after #15.

### Round 4 — residuals

❓ **Q28** - **Cleanup jobs?**: expired verification rows purge lazily on
lookup; Better Auth's rate-limit rows likewise; `request_limits` is bounded;
expired *sessions* are deleted only when presented, so abandoned ones
accumulate.

➡️ No cron in this slice; hand the session sweep
(`DELETE FROM session WHERE expires_at < now()`) and the optional
`request_limits` sweep to slice 7's cron family.

---

❓ **Q29** - **ADR-0010's revisit trigger**: "when sign-up stops disclosing
*and* rate limiting exists, reconsider whether `not_found` should soften".
Rate limiting now exists; but with `requireEmailVerification` deliberately
off, sign-up keeps answering 422 for a registered email.

➡️ The trigger stays half met; `not_found` stays honest (its copy widened to
cover unverified targets truthfully). Softening it while sign-up discloses
would be the theater ADR-0010 names. Enumeration through the new endpoints is
already silent: `send-verification-otp` and `request-password-reset` answer
`{ success: true }` for unknown emails without sending; `verify-email` reveals
existence only to someone already holding the code.

---

❓ **Q30** - **`freshAge`, the `expo()` plugin, `trustedOrigins`** — anything
to touch?

➡️ No. Codes carry no callback URLs; the expo plugin's deep-link cookie hook
only matters for OAuth callbacks (slice 2); `freshAge` only guards Better
Auth's own sensitive routes, which we don't call.

---

❓ **Q31** - **Email change mechanism** (slice 3 inherits it): the OTP plugin
has `request-email-change { newEmail }` (code to the *new* address) and
`change-email { newEmail, otp }` (swaps and verifies);
`changeEmail.verifyCurrentEmail: true` first demands a code to the *current*
inbox, which stops a stolen session from re-homing the recovery channel.

➡️ Decide the mechanism now: OTP plugin `changeEmail: { enabled: true,
verifyCurrentEmail: true }`; slice 3 owns the settings UI; core link-based
`user.changeEmail` stays off. If slice 3 adds lookup-by-handle beside
lookup-by-email (its hand-off from slice 4), the verified-target filter
applies to it identically.

---

❓ **Q32** - **The keeper's view after a deletion, against ADR-0012's
transparency rule**: `GET /pacts` carries the Ledger for every listed pact.

➡️ Consistent by construction: the departed user's own pacts are unlisted
(soft-deleted), so their Ledger is unreachable; the pacts they kept are still
listed for their creators with the full Ledger and a `deleted` keeper. No
special-casing in the list route.

**Owner answers (round 4)**

- Q28: Agreed.
- Q29: Agreed — and I'd rather keep sign-up's honest 422 than lose auto
  sign-in to hide a fact the friends route states anyway.
- Q30: Leave them.
- Q31: Yes — email is the recovery channel; two codes for a rare flow is fine.
- Q32: Good; nothing to add.

Frontier empty after round 4.

## Decisions

1. The slice ships now, independent of the check-ins → cron chain; it touches
   auth tables plus one small limiter table, and reuses
   `server/lib/severance.ts`.
2. Every email-proven action (verification, password reset, and — in slice 3 —
   email change) uses a six-digit one-time code typed into the app via the
   `emailOTP` plugin. No links, callback URLs, deep links, or hosted pages.
3. Code parameters: 6 digits, 10 minutes, 3 attempts then invalidated,
   rotate on resend, stored plain.
4. Plugin wiring: `emailOTP({ sendVerificationOnSignUp: true, expiresIn: 600 })`;
   `overrideDefaultEmailVerification` off; `requireEmailVerification` off
   (sign-up keeps auto sign-in and keeps disclosing duplicates — ADR-0010's
   revisit trigger stays half met); core link endpoints unconfigured.
5. Provider: Resend, plain-text mail, one `server/lib/mailer.ts`
   (`sendMail({ to, subject, text })`). Production requires `RESEND_API_KEY`
   and `EMAIL_FROM` (fail-fast via `required()`); dev logs the mail to the API
   console; tests read an exported in-memory `outbox`.
6. Human prerequisite: a domain the owner controls, verified in Resend
   (SPF/DKIM). Until then production mail cannot send.
7. Verification gates the social graph, not sign-in ("identity before
   contact"): sign-up still auto-signs-in and mails a code.
8. The gate is two checks in `POST /friends/requests`: unverified sender → 403
   `{ code: 'email_unverified' }`; unverified or tombstoned target →
   `not_found`. The ADR-0010 result set is unchanged; the `not_found` copy
   becomes "No verified account has that email yet." so it stays true.
   Nothing else is gated; the effect is transitive.
9. No backfill: the existing accounts verify by typing a code; their standing
   accepted bonds keep working.
10. A verified account never reverts to unverified.
11. Squatted addresses are reclaimed through *Forgot password* (the OTP reset
    flips `emailVerified`); no cleanup cron, no reclaim flow.
12. Sessions: `expiresIn` 90 days, `updateAge` 1 day (sliding). Bearer tokens
    on every platform, including web's localStorage; revisit only if web
    becomes a primary surface sharing a first-party domain with the API.
13. Any 401 on a token-bearing request signs the client out, through one seam
    in `api.ts` (a registered handler pointing at `useAuth.signOut`), below
    the never-throw refreshers.
14. `revokeSessionsOnPasswordReset: true`; deletion deletes all session rows.
15. Better Auth's limiter: `storage: 'database'` (the CLI generates its
    `rateLimit` table); defaults and built-in rules otherwise;
    production-only as today.
16. Hono limiter (ADR-0010's assignment): `server/lib/rate-limit.ts`, a
    fixed-window middleware over a hand-written `request_limits(key, count,
    window_start)` table, one atomic upsert per request, keyed per
    authenticated user, always on. `POST /friends/requests`: 20 per hour.
    `POST /users/me/delete`: 5 per hour. 429 with `Retry-After`. A Vercel WAF
    rule is optional ops, not code.
17. `minPasswordLength: 8`; register and reset validate 8; login validates
    non-empty only.
18. Account deletion is anonymization + severance, in our own
    `POST /users/me/delete { password }`; Better Auth's `deleteUser` stays
    disabled. Rule: your contracts leave with you; contracts you witnessed
    stay with their creators.
19. Deletion cascade (one transaction): `severPactsInvolving` (pending
    proposals decline, active pacts cancel with twin cascade and the
    completed-twin guard); soft-delete all pacts the user created; soft-delete
    all their friendships (blocked rows in both directions included);
    hard-delete their notifications, sessions, accounts, and verification
    rows; anonymize the user row (`deleted-<id>@mypact.invalid`, name
    `deleted`, `emailVerified` false, defaults, `deletedAt` stamped).
    Check-ins stay attached to the soft-deleted pacts; the Sweep never meets a
    departed user.
20. Password confirmation uses `(await auth.$context).password.verify`. OAuth
    accounts (slice 2) need a different confirmation (fresh session or code).
21. `deletedAt` is a Better Auth additional field on `user` (`type: 'date'`,
    `input: false`, `returned: false`) so `auth:schema` regeneration keeps it.
22. Tombstones render as `username: 'deleted'` with a blank email from
    `profile()`; every lookup by email filters `deletedAt IS NULL`.
23. Wire/profile shape gains `emailVerified: boolean`; no persist-version bump.
24. Client surfaces: `forgot-password` (signed-out, two steps, auto sign-in on
    success); `verify-email` modal (signed-in; opens once after registration
    via an in-memory one-shot flag; reachable from the Friends tab); a
    Friends-tab verify card replacing the invite input while unverified;
    "Forgot your password?" on login; "Delete my account" in the Danger zone
    with a password confirm sheet.
25. Migration: `user.deleted_at`, the `rateLimit` model's table,
    `request_limits`; nothing on domain tables; number assigned at
    implementation (after slice 4's `0003`).
26. Tests: `server/routes/auth.test.ts` (Better Auth end to end, real
    tokens), gate and limiter cases in `friends.test.ts`, deletion and
    limiter cases in `users.test.ts`, `server/lib/rate-limit.test.ts`;
    screens verified manually.
27. No cleanup crons here; the abandoned-session sweep (and an optional
    `request_limits` sweep) go to slice 7.
28. Docs: `.env.example`, `docs/backend-setup.md` ("Email transport", "How
    auth works"), README auth bullet, CLAUDE.md verification loop.
29. Email change (slice 3) uses the OTP plugin's `changeEmail` with
    `verifyCurrentEmail: true`; core link-based `user.changeEmail` stays off;
    any future lookup-by-handle inherits the verified-target filter.
30. Sub-issues: (1) mailer + codes + gate + verify screen + config + limiters;
    (2) reset screens; (3) deletion endpoint + UI. (1) lands after #15 or
    rebases over it.
31. Untouched on purpose: `freshAge`, the `expo()` plugin, `trustedOrigins`,
    sign-up's honest 422, counterpart emails in `GET /friends`.

## Proposed ADRs

Drafted as `docs/adr/draft-1-<slug>.md`; integrated as ADR-0014…0017 in
this order (see "Integrated" at the end of this file for the slug → number
map).

### ADR-0014 — email-codes-over-links

```markdown
# ADR 0014: Email-proven actions use one-time codes, never links

Date: 2026-09-14
Status: accepted

## Context

Password reset, email verification and (later) email change all need proof
that the caller controls an inbox. Better Auth's core flows prove it with a
link: the mail carries `${API}/api/auth/reset-password/<token>?callbackURL=…`
or `verify-email?token=…`, and the API redirects to the `callbackURL` once the
token is consumed. That redirect needs somewhere to land. On native the
options are a custom-scheme redirect out of a browser (`mypact://…` — a
confirm dialog on iOS, nothing to open in Expo Go, dead when the mail is read
on a laptop) or universal links (a hosted `apple-app-site-association`, a dev
build, and a web domain the project does not have). The web build has no host
at all. The repo has no email transport of any kind today.

The installed Better Auth (1.6.17) ships an `emailOTP` plugin whose endpoints
cover every flow we need — `/email-otp/send-verification-otp`,
`/verify-email`, `/request-password-reset`, `/reset-password`,
`/request-email-change`, `/change-email` — with a six-digit code the client
types in.

## Decision

Every action that must be proven by email uses a one-time code typed into the
app. No flow in this app carries a callback URL, a deep link, or a hosted
landing page; the same screens serve iOS, Android, web and Expo Go.

- Plugin: `emailOTP({ sendVerificationOnSignUp: true, expiresIn: 600 })` —
  six digits, ten minutes, three attempts then the code dies, a resend
  rotates the code, plain storage (rows live minutes; tests read them).
  `overrideDefaultEmailVerification` stays off (the plugin's sign-up hook
  requires that) and `requireEmailVerification` stays off (see the
  verification-gate ADR, ADR-0015). The core link endpoints are left unconfigured.
- One mailer, `server/lib/mailer.ts`, `sendMail({ to, subject, text })`:
  Resend in production (`RESEND_API_KEY` and `EMAIL_FROM` are required there,
  fail-fast like `DATABASE_URL`), a console log plus an exported in-memory
  `outbox` otherwise — dev reads the code in the API terminal, tests read the
  outbox. Plain text, three subjects, the code in the subject line.
- The reset flow ends with the client signing in with the new password;
  `revokeSessionsOnPasswordReset` is on, so every other device is signed out.

## Considered options

- **Link flows with the `mypact://` scheme as callback.** Rejected: fragile
  on iOS, impossible in Expo Go, and dead across devices.
- **Universal / App Links.** Rejected: needs a hosted domain, AASA files and
  a dev build — infrastructure for a problem a code does not have.
- **Magic-link sign-in instead of passwords.** Rejected: same landing-page
  problem, and passwords are the one flow that already works.

## Consequences

- A hosted domain is still required, but only for mail delivery (Resend's
  sending domain), not for routing users anywhere.
- Brute force is bounded twice: three attempts per issued code, and the
  plugin's own per-path rate-limit rules (3 sends per minute per IP).
- OAuth (slice 2) is the only remaining flow that redirects; email change
  (slice 3) reuses the plugin's `changeEmail` endpoints with
  `verifyCurrentEmail: true`.
```

### ADR-0015 — verification-gates-the-graph

```markdown
# ADR 0015: Email verification gates the social graph, not sign-in

Date: 2026-09-14
Status: accepted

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
```

### ADR-0016 — account-deletion-is-anonymization

```markdown
# ADR 0016: Deleting an account anonymizes the user and severs its contracts; witnessed contracts stay

Date: 2026-09-14
Status: accepted

## Context

There is no way to delete an account, and App Store guideline 5.1.1(v)
requires one in-app. The schema's answer would be a hard delete: every user
foreign key cascades — `friendships` (soon `blocked_by_id` too), `check_ins`,
`notifications`, and both `pacts.creator_user_id` **and**
`pacts.keeper_user_id`. Deleting a user therefore erases every pact they ever
*witnessed*, completed ones included, along with the creator's Ledger on them
(server-authoritative since ADR-0012) — other people's history, destroyed by
a friend leaving. That contradicts "seals and history survive" (ADR-0007) and
the completed-twin guard (ADR-0006). Better Auth's own `/delete-user`
endpoint is exactly that hard delete.

## Decision

Deletion is our own endpoint, `POST /users/me/delete { password }`, and it
follows one rule: **your contracts leave with you; contracts you witnessed
stay with their creators.** In a single transaction:

1. **Sever** every live contract involving the user (`severPactsInvolving`,
   a sibling of the block cascade): pending proposals where they are creator
   or keeper decline; active pacts where they are creator or keeper cancel
   through `voidActivePact`, so mutual twins cascade and completed twins
   stand.
2. **Soft-delete** every pact the user created, whatever its status. Their
   check-ins stay attached to those rows — invisible, keyed by id, no
   personal data (`check_ins.deleted_at` stays unused, per ADR-0012).
3. **Soft-delete** every friendship touching the user, any status — blocked
   rows in either direction included: a block on a departed user has nothing
   left to protect, and lifting one is exactly a soft-delete (ADR-0009).
4. **Hard-delete** the user's notifications, sessions, credential and OAuth
   accounts, and verification rows carrying their email.
5. **Anonymize** the user row in place: `email = deleted-<id>@mypact.invalid`
   (RFC 2606 reserves `.invalid`), `name = 'deleted'`, `emailVerified = false`,
   `image = null`, defaults for timezone / notificationTime / tintIndex,
   `deletedAt = now`.

Pacts the user merely kept remain with their creators, Ledger included; the
tombstone renders as `username: 'deleted'` with a blank email (`profile()`
owns that). Every lookup by email excludes tombstones. The Sweep (ADR-0013)
never meets a departed user: their own pacts are cancelled and soft-deleted,
so neither the device trigger nor the cron has anything to record. The
original address is free again — a returning person registers a fresh, empty
account.

Confirmation is the account password, verified with
`(await auth.$context).password.verify` — the same check Better Auth uses —
behind the per-user limiter (5 attempts per hour). `deletedAt` is declared as
a Better Auth additional field (`type: 'date'`, `input: false`,
`returned: false`) so CLI regeneration keeps it.

## Considered options

- **Hard delete with `keeper_user_id` set null.** Rejected: a nullable keeper
  is the permanent "unwitnessed pact" state ADR-0007 already refused.
- **Severance, then Better Auth's hard delete.** Rejected: severance handles
  live contracts, but the cascade still erases completed witnessed history.
- **Better Auth `deleteUser` with a `beforeDelete` hook.** Rejected: the hook
  runs before the same cascade; the hard delete is the problem, not its
  timing.

## Consequences

- Deletion is App-Store-visible: a "Delete my account" entry in Settings'
  Danger zone with a password confirm sheet ships with the endpoint.
- Check-ins persist under a tombstone id. If a legal need for their erasure
  ever arises it is one extra statement inside the same transaction.
- OAuth accounts (slice 2) have no password and need a different
  confirmation — a fresh session or an emailed code.
- If usernames become unique handles (slice 3), the uniqueness index must
  exclude tombstones (`WHERE deleted_at IS NULL`, the ADR-0002 idiom), since
  every tombstone is named `deleted`.
- Slice 4's hand-off assumed blocked rows would cascade on deletion; with
  anonymization nothing cascades, and step 3 covers them.
```

### ADR-0017 — bearer-sessions-and-rate-limits

```markdown
# ADR 0017: Bearer sessions on every platform, 90 days sliding; rate limits on both routers

Date: 2026-09-14
Status: accepted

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
```

## CONTEXT.md additions

Add a new section after **Pact** (before **Check-ins**):

```markdown
## Account

**Verified account**:
An account whose owner has proven the address by typing the code mailed to
it. Only verified accounts can invite Witnesses or be found by email —
*identity before contact*, the sibling of consent before binding.
Verification never lapses; changing the address proves the new one in the
same step. _Avoid_: "confirmed", "activated" — the account works before
verification; only the graph is closed to it.

**Code**:
The six-digit one-time code that proves an email-owned action (verification,
password reset, email change). Typed into the app, it expires in ten minutes
and dies after three wrong attempts. _Avoid_: "link", "magic link"; "token"
belongs to the session.

**Deleted account**:
The anonymized remnant of a user who deleted their account — address and
name blanked, credentials and sessions gone, `deletedAt` stamped. It survives
only as the counterpart of contracts that outlived its owner (pacts they
kept), rendered as "deleted". A deleted account's own contracts leave with
it; contracts it witnessed stay with their creators. _Avoid_: "ghost user",
"former user", "removed user".

**Session**:
A signed-in device's bearer token, valid for 90 days from its last use, held
in the device's secure storage (browser storage on web). Password reset and
account deletion revoke every session at once. _Avoid_: "login" for the
stored record.
```

## PRD draft

**Title:** PRD: hardening email+password auth — codes, the verification gate,
account deletion, 90-day sessions, rate limits on both routers (slice 1)

**Body:**

PRD from the 2026-09-14 grilling session on slice 1 (see
`docs/grill-outcomes/1-auth-hardening.md` for the full record). Durable
decisions are recorded in ADR-0014 (email codes over links),
ADR-0015 (verification gates the graph), ADR-0016 (account deletion is anonymization)
and ADR-0017 (bearer sessions and rate limits); vocabulary in `CONTEXT.md`
(Verified account, Code, Deleted account, Session). It discharges ADR-0010's
two assignments to this slice (a non-Better-Auth limiter on
`/api/friends/requests`; the verified-target decision).

### Problem Statement

Auth is the only fully real slice, and it has four holes that the domain
endpoints now lean on. Anyone can register someone else's email and receive
the friend requests meant for them — becoming that person's Witness or Keeper
with sight into their pacts — while the real owner is locked out of their
own address. A forgotten password is a lost account: there is no reset, no
verification, and no email transport anywhere in the repo. There is no way to
delete an account, which App Store guideline 5.1.1(v) requires in-app; and the
schema's only answer would be a hard delete that erases every pact the user
ever witnessed — other people's history. Sessions expire after a week of
absence, exactly when a lapsed user returns, and only the launch-time check
notices. Rate limiting exists in name only: its memory store is per-instance
on Vercel, and it never sees the Hono routes, so the honest `not_found`
lookup ADR-0010 kept has no mitigation yet.

### Solution

Every email-proven action becomes a six-digit code typed into the app (no
links, nothing to host); Resend delivers it in production and the API console
in development. Verification gates the social graph and nothing else: sign-up
still walks straight in, but an unverified account can neither invite
Witnesses nor be found by email — *identity before contact*. A squatted
address is reclaimed through the reset flow itself. Deleting an account
anonymizes the user, severs their live contracts, and takes their own pacts
with them while contracts they witnessed stay with their creators. Sessions
last 90 days from last use, any 401 signs the client out, and reset or
deletion revoke every device. Better Auth's limiter moves to Postgres; a
per-user Hono limiter guards the friends lookup and the delete route; and
passwords grow to eight characters.

### User Stories

1. As a new user, I want to enter the app the moment I register, so that
   verification never stands between me and my first look around.
2. As a new user, I want a six-digit code mailed to me at sign-up and a place
   to type it, so that proving my address takes seconds on any device.
3. As a user who skipped the code, I want the Friends tab to tell me
   verification is what unlocks inviting witnesses, with a resend button.
4. As a user, I want nobody to reach me at an address they haven't proven, so
   that an impostor can never receive my friends' requests or see my pacts.
5. As the real owner of a squatted address, I want "Forgot password" to hand
   me the account, so that someone else's registration can't lock me out.
6. As a user who forgot my password, I want to request a code, type it with
   a new password, and land signed in.
7. As a user who reset my password, I want every other device signed out, so
   that a lost phone stops working.
8. As a user, I want to delete my account from Settings after typing my
   password, so that leaving is mine to do and irreversible.
9. As a departing user, I want my own pacts and check-ins to leave with me
   and my friends to no longer see me listed.
10. As a friend of a departing user, I want the pacts they witnessed for me to
    survive — completed ones completed, active ones cancelled — with the
    keeper shown as deleted rather than my history vanishing.
11. As a departing user, I want my address free to register again later.
12. As a daily user, I want to stay signed in for a season, so that a lapse
    never greets me with a login form.
13. As a user whose session was revoked or expired, I want the app to sign me
    out cleanly on the next request, not to fail silently.
14. As the operator, I want brute-force attempts on codes, sign-in, the
    witness lookup and the delete confirmation throttled on Vercel, not just
    on one warm instance.
15. As a developer, I want to run the whole flow locally with no mail
    provider, reading codes from the API terminal.

### Implementation Decisions

**Schema / migration.** One migration (numbered after slice 4's `0003` and
whatever slice 6 has queued): `user.deleted_at timestamp` (declared as a
Better Auth additional field `deletedAt` — `type: 'date'`, `required: false`,
`input: false`, `returned: false` — then `npm run auth:schema`); the
`rateLimit` model's table that the CLI generates once
`rateLimit.storage = 'database'` is set (id, key, count, last_request); and a
hand-written `request_limits` table in `server/db/schema.ts`
(`key text primary key`, `count integer not null`,
`window_start timestamptz not null`). No change to pacts, check-ins,
friendships or notifications; no data backfill.

**Auth configuration (`server/auth.ts`).** `emailAndPassword: { enabled,
minPasswordLength: 8, revokeSessionsOnPasswordReset: true }`;
`session: { expiresIn: 60*60*24*90 }` (updateAge stays 1 day);
`rateLimit: { storage: 'database' }` (enabled stays production-only);
`plugins: [expo(), bearer(), emailOTP({ sendVerificationOnSignUp: true,
expiresIn: 600, sendVerificationOTP })]` — no `overrideDefaultEmailVerification`
(the plugin's sign-up hook requires it off), no `requireEmailVerification`,
no core `emailVerification` config. `user.deleteUser` stays disabled.

**Email transport.** `server/lib/mailer.ts` exports
`sendMail({ to, subject, text })` and `outbox`. Production: Resend (`resend`
SDK) with `RESEND_API_KEY` and `EMAIL_FROM` required through `env.ts`'s
`required()`; otherwise console log + push onto `outbox`. Three plain-text
mails whose subject carries the code: verification, password reset, email
change (slice 3 uses it). `.env.example` documents both variables.

**Hono limiter (`server/lib/rate-limit.ts`).** `rateLimit({ name, max,
windowSeconds })` returns Hono middleware; it reads `c.get('user')` (401 if
absent) and runs one statement against `request_limits`:
`INSERT (key, count, window_start) VALUES (:key, 1, now()) ON CONFLICT (key)
DO UPDATE SET count = CASE WHEN request_limits.window_start < now() - :window
THEN 1 ELSE request_limits.count + 1 END, window_start = CASE WHEN … THEN now()
ELSE request_limits.window_start END RETURNING count, window_start`. If
`count > max` → 429 `{ error }` with `Retry-After` seconds; else `next()`.
Mounted on `POST /friends/requests` (`friend-requests`, 20, 3600) and
`POST /users/me/delete` (`delete-account`, 5, 3600). Always on.

**Verification gate (`server/routes/friends.ts`).** Two checks in
`POST /requests` only: caller `emailVerified === false` → 403
`{ error: 'Verify your email before inviting witnesses.', code:
'email_unverified' }`; target lookup adds `email_verified = true AND
deleted_at IS NULL` so unverified and deleted accounts read as `not_found`.
No other route reads verification. `profile()` (`routes/shared.ts`) gains
`emailVerified` and renders tombstones as `{ username: 'deleted', email: '' }`.
Sequence after #15 (which edits the same file); the change is one `use()`
and two predicates.

**Password reset.** Pure Better Auth: `POST /auth/email-otp/request-password-reset
{ email }` then `POST /auth/email-otp/reset-password { email, otp, password }`.
The client signs in with the new password on success.

**Account deletion (`server/routes/users.ts`).** `POST /users/me/delete
{ password }` behind the limiter. Verify with
`(await auth.$context).password.verify({ hash: credentialAccount.password,
password })`; 400 on mismatch, 400 if no credential account. Then one
transaction: `severPactsInvolving(tx, me.id)` (new in
`server/lib/severance.ts`: decline pending proposals where creator or keeper is
me; `voidActivePact` every active pact where creator or keeper is me);
soft-delete pacts where `creator_user_id = me` (all statuses); soft-delete
friendships where I am requester or addressee (any status, blocked included);
delete my notifications, sessions, accounts, and verification rows whose
identifier contains my email; anonymize the user row
(`deleted-<id>@mypact.invalid`, `name = 'deleted'`, `emailVerified = false`,
`image = null`, timezone `UTC`, notificationTime `08:00`, tintIndex 0,
`deletedAt = now`). Respond `{ ok: true }`.

**Sessions and the 401 seam.** `api.ts` gains `setUnauthorizedHandler(fn)`;
`call()` invokes it when `res.status === 401` and the request carried a token.
`use-auth.ts` registers `signOut` at module init. `_layout.tsx`'s launch
`fetchMe` keeps its network-failure tolerance and loses its bespoke 401 branch.

**Client.** `ApiProfile` / `User` gain `emailVerified` (no persist bump).
`api.ts` gains `requestVerificationCode`, `verifyEmailCode`,
`requestPasswordReset`, `resetPasswordWithCode`, `deleteAccountApi`.
`use-auth.ts` gains `deleteAccount(password)` (server call, then the same local
wipe as `signOut` without the revoke request, plus cancelling the local
reminder) and an in-memory `promptVerification` one-shot flag set by `signUp`.
Routes: `forgot-password` in the signed-out group (email step → code + new
password step → auto sign-in); `verify-email` modal in the signed-in group
(address shown, 6-digit input with `textContentType="oneTimeCode"` /
`autoComplete="one-time-code"`, Resend, Later; success → `fetchMe` →
`adoptIdentity` → back). `index` opens the modal once when the flag is set.
Friends tab: while `!me.emailVerified`, a verify card replaces the invite
input; `SEND_FEEDBACK.not_found` becomes "No verified account has that email
yet."; a 403 `email_unverified` or a 429 renders its server message. Login:
"Forgot your password?" link; password validation is non-empty only.
Register: 8-character copy and one footnote sentence about the code.
Settings Danger zone: "Delete my account" → confirm sheet (consequence copy +
password) → `deleteAccount`.

### Testing Decisions

Route tests at the request seam over real local Postgres, asserting status,
shape, and a subsequent read — no internals. Better Auth's limiter is off
outside production; ours is always on and asserted directly.

- **`server/routes/auth.test.ts`** (new; drives Better Auth's real handler
  with real tokens from `set-auth-token`, no session mock): sign-up produces
  one outbox mail and an `email-verification-otp-<email>` row; three wrong
  codes invalidate it; the right code makes `GET /users/me` report
  `emailVerified: true`; `request-password-reset` for an unknown email returns
  200 with no mail and no row; reset makes the old password fail, the new one
  succeed, and the pre-reset token 401.
- **`friends.test.ts`**: unverified sender → 403 `email_unverified`;
  unverified target → `not_found`; tombstone target → `not_found`; verified
  pair unchanged; the 21st request within the window → 429 with
  `Retry-After`; ageing the row's `window_start` past the window resets it.
- **`users.test.ts`**: wrong password → 400 and nothing changes; the 6th
  wrong attempt → 429; success → the real token is 401; the friend's
  `GET /friends` no longer lists the pair; the friend's active solo pact kept
  by the deleted user is `cancelled` with counterpart `username: 'deleted'`,
  `email: ''`; the deleted user's own pacts are absent from the friend's list;
  a completed kept pact stands with its ledger; a mutual active twin of the
  friend is `cancelled`; re-registering the same address succeeds with a new
  id. Harness gains tracking for rows created through the auth handler.
- **`server/lib/rate-limit.test.ts`**: the upsert's window arithmetic (fresh
  key, increment, reset after the window, concurrent hits collapse to one
  count).
- **Manual** (CLAUDE.md loop, two throwaway accounts): register → read the
  code in the API terminal → verify; invite before/after verification; forgot
  password from the login screen; delete an account and watch the friend's
  shelf.

### Acceptance criteria

- A fresh registration lands in the app immediately, a code is mailed
  (console locally), and the verify modal opens once.
- Unverified accounts get 403 on sending requests and read as `not_found` to
  others; verified pairs are unaffected; the two existing accounts keep their
  bonds and verify by code; `not_found` copy is the widened, true sentence.
- Forgot-password works end to end from the login screen on web and native
  (Expo Go included) and signs out other devices.
- Deleting an account requires the password, is limited to 5 attempts an
  hour, signs the device out, frees the address, and leaves friends'
  witnessed pacts intact with a `deleted` keeper.
- `POST /friends/requests` answers 429 after 20 calls in an hour per user.
- Sessions survive 89 days of absence and die at 90 (a config-level assertion
  is enough); any 401 signs out.
- `npx tsc --noEmit`, `npx expo lint`, `npm test` green; migration applied
  with `npm run db:migrate`.
- Docs updated: `.env.example`, `docs/backend-setup.md` ("Email transport",
  "How auth works"), README auth bullet, CLAUDE.md verification loop.

### Out of Scope

- OAuth (slice 2): account linking, Apple relay addresses, a non-password
  deletion confirmation for OAuth accounts.
- Settings (slice 3): change password, change email (mechanism decided: OTP
  plugin `changeEmail` with `verifyCurrentEmail: true`), re-homing the delete
  entry, "sign out everywhere", lookup-by-handle (inherits the verified
  filter).
- Softening `not_found` (ADR-0010's trigger stays half met by decision).
  Abandoned-session and `request_limits` sweeps (slice 7). Cookies on web.
  Vercel WAF rules. HTML mail templates.
- Erasing a deleted user's check-ins (one statement if ever needed).

### Suggested sub-issues

1. **Codes, mailer, verification gate, sessions and both limiters** — server
   config + mailer + `deletedAt` / `rateLimit` / `request_limits` migration +
   `server/lib/rate-limit.ts` + gate + `emailVerified` on the wire +
   verify-email modal + Friends card + 401 seam + 8-character passwords +
   docs. Tests: `auth.test.ts` (verification half), `friends.test.ts` gate
   and limiter cases, `rate-limit.test.ts`. Lands after #15 or rebases over
   it.
2. **Password reset** — `forgot-password` screens + login link + `api.ts`
   calls. Tests: `auth.test.ts` reset half. Depends on 1.
3. **Account deletion** — `POST /users/me/delete` + `severPactsInvolving` +
   Danger-zone sheet + `deleteAccount` action, behind the limiter. Tests:
   `users.test.ts` deletion and limiter cases. Depends on 1 (for `deletedAt`,
   tombstone `profile()`, and the limiter).

### Further Notes

- Human prerequisite before production mail: a domain the owner controls,
  verified in Resend (SPF/DKIM), and `EMAIL_FROM` set to it. Local and test
  flows need no provider.
- Use the CONTEXT.md vocabulary: Verified account, Code, Deleted account,
  Session. "Identity before contact" is the rule the gate enforces.
- Slice 4's hand-off assumed blocked rows cascade on deletion; with
  anonymization nothing cascades — the friendship soft-delete step covers
  blocked rows in both directions.

## Outcome paragraph

**Outcome:** grilled to thirty-one decisions; ADR-0014/0015/0016/0017 record
the durable ones (email codes over links; verification gates the graph;
account deletion is anonymization; bearer sessions and rate limits),
CONTEXT.md gained the Account vocabulary (Verified account, Code, Deleted
account, Session), and PRD #22 (`ready-for-agent`, sub-issues #23
codes/gate/limiters, #24 password reset, #25 account deletion)
carries the spec. The loose
plan's link flows are withdrawn: every email-proven action is a six-digit
code typed into the app via Better Auth's `emailOTP` plugin — no deep links,
callback URLs or hosted pages — through one plain-text mailer (Resend in
production; console and outbox otherwise). Verification gates the graph, not
sign-in ("identity before contact", ADR-0006's sibling): sign-up still walks
in, but an unverified account can neither invite witnesses nor be found by
email, and a squatted address is reclaimed through the reset flow itself,
which flips `emailVerified`. Account deletion is anonymization plus
severance in our own endpoint — a hard delete would cascade through
`pacts.keeper_user_id` and erase friends' witnessed history — under the rule
*your contracts leave with you; contracts you witnessed stay with their
creators*, password-gated, with its Danger-zone sheet (App Store 5.1.1(v)).
Sessions become 90-day bearer tokens sliding daily on every platform
including web's localStorage; any 401 signs out; reset and deletion revoke
all devices; Better Auth's limiter moves to Postgres, and ADR-0010's
assignment is met by a per-user Hono limiter on `/friends/requests` and the
delete route. One human prerequisite: a sending domain verified in Resend.
Feeds slice 2: OAuth accounts need a non-password deletion confirmation.
Feeds slice 3: change-email via OTP with `verifyCurrentEmail`,
tombstone-aware handles. Feeds slice 7: the abandoned-session sweep.

## Hand-offs

**Slice 2 (OAuth)**
- Sessions from social sign-in follow the same 90-day sliding policy; nothing
  to configure.
- Google-verified emails arrive with `emailVerified: true`, so the graph gate
  passes; Apple relay addresses are verified but un-invitable by email —
  that slice's own probe.
- Account deletion is password-gated; OAuth accounts have no credential row,
  so slice 2 must add a second confirmation path (a fresh session via
  `freshAge`, or an emailed code) before enabling social sign-in.
- Account linking must never link a social login onto an *unverified*
  password account (the squat scenario); Better Auth's default linking rules
  are the thing to verify there.
- The only redirect-based flow left in the app is OAuth; the `expo()` plugin
  and `trustedOrigins` were untouched by this slice.

**Slice 3 (profile/settings)**
- Email change mechanism is decided: `emailOTP({ changeEmail: { enabled: true,
  verifyCurrentEmail: true } })` → `POST /auth/email-otp/request-email-change`
  (code to the current inbox first, then to the new address) and
  `POST /auth/email-otp/change-email`. Core `user.changeEmail` stays off. A
  verified account never becomes unverified.
- Change password: core `POST /auth/change-password { currentPassword,
  newPassword, revokeOtherSessions: true }`, 8-character minimum.
- Deletion lives in the Danger zone today; slice 3 may re-home it but must
  keep it one tap from Settings. "Sign out everywhere" is
  `POST /auth/revoke-other-sessions` if wanted.
- The profile wire shape now carries `emailVerified`; tombstones render as
  `username: 'deleted'` with a blank email. If usernames become unique handles,
  the index must exclude tombstones (`WHERE deleted_at IS NULL`); lookup-by-
  handle inherits the verified-target filter.
- The mailer (`server/lib/mailer.ts`) is the only transport; add subjects
  there, never a second sender.

**Slice 4 (friends, #15–#17 in flight)**
- Sub-issue 1 here touches `POST /friends/requests` (one `use()`, two
  predicates) and must land after #15 or rebase over it.
- `not_found` now also means "unverified" or "deleted"; the copy is "No
  verified account has that email yet." ADR-0010's revisit trigger stays half
  met by decision (sign-up still discloses).
- The 401 seam sits below the never-throw refreshers, so #17's
  launch/foreground refetches surface a dead token as a clean sign-out.

**Slice 7 (cron)**
- Add `DELETE FROM session WHERE expires_at < now()` to the cron family; an
  optional `request_limits` sweep (`window_start < now() - 1 day`) can ride
  along; verification and Better Auth rate-limit rows need no sweep.
- The Sweep never meets a departed user: their pacts are cancelled and
  soft-deleted before the user row is anonymized.

**Everyone**
- Production needs `RESEND_API_KEY` and `EMAIL_FROM` on a verified domain;
  local dev reads codes from the `npm run api` terminal; tests read
  `outbox` from the mailer.
- Any 401 on a token-bearing request signs the client out — new code must
  not add per-call 401 handling.
- `rateLimit({ name, max, windowSeconds })` in `server/lib/rate-limit.ts` is
  the per-user limiter for any Hono route that needs one; Better Auth's
  covers only `/api/auth/*`.

## Integrated

- ADR-0014 email-codes-over-links (was draft-1-email-codes-over-links)
- ADR-0015 verification-gates-the-graph (was draft-1-verification-gates-the-graph)
- ADR-0016 account-deletion-is-anonymization (was draft-1-account-deletion-is-anonymization)
- ADR-0017 bearer-sessions-and-rate-limits (was draft-1-bearer-sessions-and-rate-limits)
- PRD #22; sub-issues #23, #24, #25
- Next free ADR number: 0018
