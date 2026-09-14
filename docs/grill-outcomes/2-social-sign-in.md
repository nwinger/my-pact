# Grill outcome — slice 2: Google / Apple sign-in, from 501 stub to working OAuth

Date: 2026-09-14
Mode: self-answered grilling per `docs/grill-outcomes/AGENT-BRIEF.md` (interviewer and
owner played by the same agent). Slice 1 (auth hardening) was grilled in parallel; every
coupling to it is decided from Better Auth's actual behaviour and listed under Hand-offs.

Grounding: `docs/grill-prompts.md` §2, CLAUDE.md, CONTEXT.md, README, ADR-0001…0008,
`docs/backend-setup.md`, slice 5/10 outcome paragraphs, PRD #10; code:
`server/auth.ts`, `server/env.ts`, `server/app.ts`, `server/routes/users.ts`,
`server/test/harness.ts`, `src/store/use-auth.ts`, `src/store/use-store.ts`,
`src/lib/api.ts`, `src/components/auth-bits.tsx`, `src/app/{login,register,_layout}.tsx`,
`app.json`, `package.json`; installed source of `better-auth@1.6.17` and
`@better-auth/expo@1.6.17`; Expo SDK 56, Apple and Google documentation (fetched).

## Verified facts the rounds lean on

Library facts come from the installed `node_modules` source, not memory.

- **F1 — ID-token sign-in exists and returns a bearer token.** `POST /api/auth/sign-in/social`
  with `idToken: { token, nonce?, accessToken?, refreshToken?, user?: { name: { firstName,
  lastName }, email } }` verifies the token, runs the same user-info/linking path as the
  redirect flow, sets the session cookie and returns `{ redirect: false, token, user }`; the
  bearer plugin's after-hook copies the cookie value into `set-auth-token` on every response
  that sets the session cookie (`dist/api/routes/sign-in.mjs`, `dist/plugins/bearer/index.mjs`).
  Exactly the contract `signInEmail` already consumes (`src/lib/api.ts`).
- **F2 — Linking rules (`dist/oauth2/link-account.mjs`).** With an existing user at the same
  email, Better Auth links implicitly only when *(provider email verified OR provider in
  `trustedProviders`)* AND *(the existing user's `emailVerified` is true — `requireLocalEmailVerified`
  defaults to `true` and is deprecated toward becoming unconditional)* AND linking is not
  disabled. Otherwise it returns `401 { message: "account not linked", code: "OAUTH_LINK_ERROR" }`
  and creates nothing. `trustedProviders` defaults to `[]`. A verified provider sign-in into an
  already-linked, unverified local user flips `emailVerified` to true.
- **F3 — Apple provider (`@better-auth/core` `social-providers/apple.mjs`).** Audience for ID
  tokens: `audience` → else `appBundleIdentifier` → else `clientId`; `maxTokenAge: 1h`; nonce is
  optional and matches raw or SHA-256. `clientSecret` is used only by `createAuthorizationURL`
  and the code exchange — never by `verifyIdToken`. The user's name comes from `idToken.user`
  when supplied; `mapProfileToUser(profile)` may override `name` and add `additionalFields`.
- **F4 — Google provider.** ID-token audience = `clientId` (string or array; index 0 pairs with
  `clientSecret` for the redirect flow). `verifyIdToken` uses Google's JWKS. `ProviderOptions.clientSecret`
  is optional in the type.
- **F5 — Expo plugin mechanics (`@better-auth/expo` `dist/index.js`, `dist/client.js`).** Server:
  after any `/callback/*`, if the redirect `Location` is a non-http(s) trusted origin it appends
  `?cookie=<set-cookie header>`; it also serves `/expo-authorization-proxy` (https-only
  authorization URLs) so the browser session receives the state cookie. Client: `idToken` bodies
  are POSTed directly with `credentials: "omit"` (no browser); redirect bodies open
  `WebBrowser.openAuthSessionAsync(proxyURL, callbackURL)`, store the returned `cookie` under
  the SecureStore key `${storagePrefix}_cookie`, and expose it through the `getCookie()` action.
  Relative `callbackURL`s become `Linking.createURL(...)`. OAuth state is a `verification` row
  (10 minutes), not a cookie (`dist/oauth2/state.mjs`).
- **F6 — Password reset creates a credential account** for users who have none
  (`dist/api/routes/password.mjs`, `resetPassword`). `deleteUser` exposes
  `beforeDelete(user, request)` / `afterDelete`. Sessions default to 7 days / `updateAge` 1 day.
  Rate limiting is production-only; `/sign-in/*` (including `/sign-in/social`) is 3 requests per
  10 s; `auth.api` server calls are exempt.
- **F7 — Expo SDK 56 (docs.expo.dev).** `expo-apple-authentication` runs in Expo Go on iOS ("the
  identifiers and values you receive will likely be different than what you'll receive in
  standalone apps"); it needs `ios.usesAppleSignIn` / the config plugin, an App ID with the
  capability and therefore `ios.bundleIdentifier`; `signInAsync` returns `user`, `identityToken`,
  `authorizationCode`, and `email`/`fullName` **on the first authorization only**; cancel throws
  `ERR_REQUEST_CANCELED`; `getCredentialStateAsync` works on devices only; the
  `AppleAuthenticationButton` supports `WHITE_OUTLINE` and `cornerRadius`; no Android or web.
  `@react-native-google-signin/google-signin` "cannot be used in Expo Go"; the free package is
  "built on the deprecated legacy Android Google Sign-In SDK — Google … may remove it from Play
  Services at their discretion"; Android needs an OAuth client per signing SHA-1 (debug,
  release, Play App Signing). `openAuthSessionAsync` (ASWebAuthenticationSession / Custom Tabs)
  is in Expo Go; `Linking.createURL` yields `exp://<ip>:8081/--/…` in Expo Go and `mypact://…` in a
  build. `npx expo run:ios|android` builds locally (Xcode / Android Studio), no EAS required.
- **F8 — Apple policy (developer.apple.com).** Guideline 4.8: an app using "a third-party or
  social login service (such as … Google Sign-In …)" for the primary account "must also offer as
  an equivalent option another login service" that limits data to name/email, lets users keep
  email private and does not track for ads; "not required if your app exclusively uses your
  company's own account setup and sign-in systems". Account deletion support page: "Apps that
  support Sign in with Apple should use the Sign in with Apple REST API to revoke user tokens."
  Client secret = ES256 JWT signed with the `.p8` key, `exp` at most 15 777 000 s (six months);
  `client_id` at the token endpoint is the App ID (bundle id) or Services ID that made the
  authorization; codes are single-use, five minutes; the first exchange returns `refresh_token`;
  `/auth/revoke` takes `client_id`, `client_secret`, `token`, `token_type_hint`. Private relay
  addresses (`@privaterelay.appleid.com`) bounce mail from unregistered sender domains. The name
  is delivered only on first authorization. HIG: custom buttons are allowed but reviewed; titles
  are limited to "Sign in / Sign up / Continue with Apple"; the button may be "no smaller than
  other sign-in buttons".
- **F9 — Google policy (developers.google.com).** Redirect URIs must be HTTPS, "hosts cannot be
  raw IP addresses", localhost is exempt from both. Basic scopes (openid/email/profile) need no
  app verification (brand verification only to show name/logo). Embedded web views are
  disallowed; system browsers are fine. Button text "Continue with Google" with the standard
  colour G on white is approved. ID tokens live one hour.
- **F10 — Repo state.** `app.json` has no `ios.bundleIdentifier` or `android.package`, no
  `eas.json`, no native folders. Social buttons render unconditionally on both auth screens and
  `signInSocial` throws a 501. The profile card already shows `me.email`; Settings edits the
  username (3–50 chars, no charset rule, not unique). `ApiError` carries `code`. The test
  harness mocks `auth.api.getSession` and drives the real Hono app over local Postgres.

## Rounds

### Round 1 — the roots

❓ **Q1 — Sequencing: is this slice worth doing now?** The chain 6 → 7 → 8 → 9 is the product
core; nothing in slice 2 is on it. Options: (a) do it now, (b) defer behind 6/7/8 and slice 1,
(c) never (email-only forever). Also: what happens to the lying stub meanwhile?

➡️ (b) Defer, with hard preconditions, and remove the stub now. Reasons: F2 means every
existing password user is `emailVerified: false` until slice 1 ships verification, so Google/Apple
sign-in for any existing user would fail with "account not linked" on day one; F8 means Google
cannot ship on iOS without Apple, and Apple sign-in drags in deletion revocation (slice 1 owns
deletion); F6 means Apple-only users need password reset (slice 1) as their escape hatch on
Android; and F10 means the repo has no bundle id, package name or dev-build workflow yet. Two
accounts exist today — there is no conversion problem to solve. The stub buttons are UI that
does nothing; ADR-0004's spirit (no masked frontier) says delete them until the feature is real.

**Owner answers.** (b). Defer until slice 1 has landed email verification, password reset and
account deletion, and slices 6–8 are in; pick it up before the first beta with strangers
(TestFlight to friends does not need it). Delete the stub now — `SocialButtons`, the two screen
handlers, `signInSocial`, the README "Google/Apple buttons" phrase — as a standalone micro-issue
that can ship immediately; keep the `AuthProvider` type (it is the truthful persisted record)
and the inert server scaffold. Settle every other decision now so the slice is ready.

---

❓ **Q2 — Provider and platform scope for v1.** Apple only, Google only, both? Which platforms?

➡️ Both providers on iOS (4.8 makes them a pair), Google only on Android (Apple has no native
Android SDK; its web flow needs HTTPS redirects and a Services ID), nothing on web in v1 (the web
surface is the dev-verification loop, not a product surface; social on web needs either a
same-site deploy for cookies or an ID-token flow — settled in Q14, not built). An Apple-only
first cut on iOS is a legal intermediate step (own-system + Apple is compliant), so the
sub-issues are ordered Apple → Google.

**Owner answers.** Agreed exactly. iOS: Apple + Google; Android: Google; web: none, buttons
hidden by platform. Apple sub-issue ships first.

---

❓ **Q3 — Integration mechanism per provider.** Candidates: (A) browser redirect for both via
Better Auth's callback + the Expo plugin's cookie-in-redirect (no native modules, Expo Go OK,
needs both client secrets, Apple secret rotation, HTTPS API for Apple, inferior iOS UX);
(B) native ID tokens for both (`expo-apple-authentication` + `@react-native-google-signin`,
no secrets at sign-in, best UX, dev build mandatory, SHA-1 per keystore, free Google package
rides a deprecated SDK); (C) hybrid — native ID token for Apple, browser redirect for Google.

➡️ (C). Apple native is the only Apple flow that is both Expo-Go-testable (F7), secret-free at
sign-in (F3), local-API-friendly (no redirect, so a LAN-IP API works) and the sheet Apple steers
native apps toward (F8). For Google the browser flow avoids a native module whose free variant
is deprecated (F7), avoids the SHA-1 dance, is Google-sanctioned (system browser, F9), works in
Expo Go, and reuses the `expo()` server plugin already installed; the cost is one static web
client secret (no rotation) and a registered redirect URI. Drive the Google handshake with the
vendor `expoClient` rather than hand-rolling the proxy/cookie contract (F5): both halves live
in the same package and upgrade together. Extract the bearer token from `getCookie()`, then wipe
the client's SecureStore copy so the session lives only in `use-auth`.

**Owner answers.** (C), with the vendor client for the Google handshake. One client stack stays
the rule for domain calls (ADR-0008 spirit); the Better Auth client is used for one handshake and
never for API calls. Bearer sessions everywhere, unchanged (ADR-0001).

---

❓ **Q4 — Account linking policy and the takeover question.** Same email via Google when a
password account exists: link, refuse, or take over? F2 says Better Auth already refuses to link
into an unverified local row (the classic pre-hijack: attacker registers victim@… with a
password, victim later signs in with Google). Options: keep defaults; set
`requireLocalEmailVerified: false` (link and flip verified); `trustedProviders: ['google','apple']`;
disable implicit linking and add settings link/unlink UI.

➡️ Keep Better Auth's defaults. They are exactly the safe rule: a verified social identity
links only into a verified local identity; an unverified password row blocks with an honest
error instead of being silently taken over — and the victim's recourse is the slice-1 password
reset, which proves ownership. No `trustedProviders` (Google and Apple already assert
`email_verified`; a trusted flag would only weaken the gate). No link/unlink settings UI in v1.

**Owner answers.** Defaults, no overrides, no settings UI. Copy for `OAUTH_LINK_ERROR` is
decided in Q10. This is why slice 1's verification must land first (Q1).

---

❓ **Q5 — Apple private relay vs invite-by-email.** Is invite-by-username or an invite link a
prerequisite, since relay users are "effectively un-invitable"?

➡️ Not a prerequisite. A relay address is a real, unique, forwarding address; the profile card
already shows `me.email`, so a relay user can share it. Inviting *by* it works today (the server
matches `user.email`). The real cost lands on slice 1 (transactional mail to relay addresses
bounces unless the sender domain is registered with Apple, F8) and slice 4 (username/link
invites are a nicer answer to enumeration anyway).

**Owner answers.** Not a prerequisite. Add a one-tap "copy my address" affordance on the
profile card's email line in this slice (it is the only bridge relay users get); everything
else goes to slices 1 and 4.

### Round 2 — downstream of the mechanism and linking choices

❓ **Q6 — Server configuration shape.** Which env vars, how is each provider activated, what
audiences, and what about Expo Go's foreign bundle id on Apple tokens?

➡️ Google: unchanged scaffold — `GOOGLE_CLIENT_ID` (the *web* client) + `GOOGLE_CLIENT_SECRET`,
activate when both exist. Apple: activate when `APPLE_APP_BUNDLE_IDENTIFIER` plus the key trio
(`APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY` — the `.p8`, base64) exist; `clientId` =
the bundle id (no Services ID until web), `appBundleIdentifier` = bundle id, `audience` =
`[bundleId]` in production and `[bundleId, 'host.exp.Exponent']` in dev so Expo Go tokens
verify (Expo Go identities are Expo-team-scoped and therefore throwaway — document it).
`APPLE_CLIENT_SECRET` as a static env var disappears (Q7). `mapProfileToUser` on both providers
derives the provisional username (Q8). In production, log a warning at boot if Google is
configured without Apple (4.8), not a throw — Android-only server configs remain legal.

**Owner answers.** As recommended. `.env.example` and `docs/backend-setup.md` are rewritten to
this list; `APPLE_CLIENT_ID` (Services ID) is documented as web-only and optional.

---

❓ **Q7 — Apple client secret, rotation, and revoke-on-delete.** The prompt's "6-month JWT — who
rotates it?" question, plus F8's "should revoke user tokens on account deletion".

➡️ Nobody rotates anything: the server never stores a client secret. It holds the `.p8` key and
mints a short-lived ES256 JWT (5-minute `exp`) whenever it needs one. Sign-in itself never needs
it (F3). It is needed for exactly one thing: exchanging the native `authorizationCode` at
sign-in so a `refresh_token` exists to revoke at deletion. Do the exchange in v1 — a user who
signed in before the exchange existed can never be revoked later, and codes expire in five
minutes, so "later" is not an option. The exchange failing fails the sign-in (fail-fast: a bad
key surfaces at the first dev sign-in, not at the first production deletion). Revocation itself
lives in slice 1's `beforeDelete` hook and is best-effort (Apple returns 200 for
already-invalid tokens).

**Owner answers.** Agreed: `POST /api/social/apple` (own Hono route, outside Better Auth's
`/api/auth/*` namespace) takes `{ identityToken, authorizationCode, fullName? }`, exchanges the
code with `client_id` = bundle id, then calls `auth.api.signInSocial` with the identity token,
the refresh/access tokens and the name, and forwards `set-auth-token`. Google needs no such
route — the vendor client hits `/api/auth/sign-in/social` directly.

---

❓ **Q8 — Username and timezone for social sign-ups.** The app requires a 3–50 char username
("how friends will know you"); Google gives a display name, Apple gives a name once and maybe a
relay email; timezone is a sign-up field the OAuth path cannot carry.

➡️ Server-derived *provisional username* via `mapProfileToUser` (pure helper
`provisionalUsername(name?, email?)`: first word of the name, lowercased, restricted to
`[a-z0-9._-]`; else the email local-part cleaned the same way; else `signer-` + 4 base36
chars; capped at 50). Better Auth applies `name` only at creation (no `updateUserInfoOnLink`,
no `overrideUserInfoOnSignIn`), so a later edit in Settings sticks. No forced "pick a name" step
in v1 — slice 3 owns username semantics. Timezone: `signInSocial` awaits
`PATCH /users/me { timezone: detectTimezone() }` before flipping `signedIn`, mirroring what the
email sign-up body carries, so the first pact can never anchor to the `UTC` default.

**Owner answers.** As recommended, including the explicit timezone PATCH. On Apple the client
passes `fullName` (first authorization only) as `idToken.user.name` so the derivation sees it.

---

❓ **Q9 — Client flow details.** Where does the flow live, how does identity adoption happen,
what about the Android callback deep link, nonce, cancellation, Apple credential revocation,
sign-out?

➡️ `use-auth.signInSocial(provider)` becomes real: Apple → `AppleAuthentication.signInAsync`
(scopes FULL_NAME, EMAIL) → `signInApple()` in `api.ts` → adopt identity → set
`{ signedIn, email, provider: 'apple', token, appleUserId }`. Google → `authClient.signIn.social({
provider: 'google', callbackURL: '/' })` from a native-only `src/lib/oauth.ts` (`createAuthClient`
+ `expoClient({ scheme: 'mypact', storagePrefix: 'mypact-oauth', storage: SecureStore })`) →
`getCookie()` → parse `session_token` → delete `mypact-oauth_cookie` → `fetchMe` → adopt →
set `provider: 'google'`. `callbackURL: '/'` makes the redirect land on the root, so no dummy
route is needed even on Android (where the Custom Tab return also reaches expo-router as a
deep link; `+native-intent` would not help because it only runs on cold-start links).
Cancellation (`ERR_REQUEST_CANCELED`, or no cookie after the browser session) is silent. No
nonce: the server never issued it, so it cannot prove freshness; replay is bounded by the 1-hour
`maxTokenAge` and TLS — pick the simpler option. Apple revocation: on launch, `provider ===
'apple'` → `getCredentialStateAsync(appleUserId)`; `REVOKED` signs out (errors ignored — the
simulator throws). Sign-out is unchanged (server revocation; nothing provider-side to clear).

**Owner answers.** All as recommended. `appleUserId` joins the persisted auth slice (additive,
no version machinery in `use-auth`). Adoption happens before `signedIn` flips, as ADR-0005
requires.

---

❓ **Q10 — UI, HIG/branding compliance, error copy.** Today: two side-by-side pills labelled
"Google" / "Apple" (titles that violate both brand guides), shown on every platform.

➡️ Stacked full-width buttons under the "or continue with" divider: on iOS the native
`AppleAuthenticationButton` (`CONTINUE`, `WHITE_OUTLINE`, pill `cornerRadius`, same height as the
Google pill) above a custom "Continue with Google" pill with the standard G; on Android the
Google pill only; on web the component renders nothing. Both auth screens keep them (social is
sign-up *and* sign-in). Copy: cancel → nothing; `OAUTH_LINK_ERROR` → "This email already has a
password account. Sign in with your password — once your email is verified, Google/Apple will
work too."; `PROVIDER_NOT_FOUND` (404) → "Google sign-in isn't set up on this server." (dev-only);
`USER_EMAIL_NOT_FOUND` → "Google didn't share an email address for this account."

**Owner answers.** As recommended; the native Apple button is non-negotiable (App Review reviews
custom ones). Existing `errorMessage()` maps by `ApiError.code`.

---

❓ **Q11 — The linking error in practice and the slice-1 coupling.** Given Q4, when exactly do
users hit "account not linked"?

➡️ Only when a password row exists at that email and is unverified. Post-slice-1 that is either
a squatter row (correct: blocked) or a user who never completed verification (recourse:
password sign-in + verify, or reset). Pre-slice-1 it is *every* password user — the concrete
reason for the sequencing in Q1. The reverse direction (social-first user registers a password)
gets Better Auth's `USER_ALREADY_EXISTS` on sign-up; the register screen's copy should point at
"sign in instead, or reset your password" — slice 1 touches that screen, so it owns the copy.

**Owner answers.** Agreed. Hand-off recorded.

### Round 3 — testing, docs, deferred designs

❓ **Q12 — Testing story: local loop per platform, automated tests.** Dev build required?
What can vitest cover without Google/Apple?

➡️ Automated (vitest over local Postgres, existing harness): activate both providers in the
test env with dummy ids, then mutate the live provider's `options.verifyIdToken` /
`options.getUserInfo` (Better Auth reads them per call) to inject fixed profiles — no test hooks
in production code. Cover: first sign-in creates a verified user with a provisional username
and a working bearer token; second sign-in reuses the user; unverified password row → 401
`OAUTH_LINK_ERROR` and no account row; verified password row → linked account row; Apple route
with a mocked `appleid.apple.com` token endpoint stores the refresh token, and a failed exchange
yields 502 and no session; `provisionalUsername` unit cases. Manual: Apple in Expo Go or a local
dev build (`npx expo run:ios`) against the LAN-IP API — no redirect, so plain `http://<lan-ip>:8787`
works; Google on the iOS Simulator / Android emulator with `EXPO_PUBLIC_API_URL=http://localhost:8787`
(Android: `adb reverse tcp:8787 tcp:8787`) because Google rejects raw-IP redirect URIs (F9);
Google on a physical device only against the deployed API. CLAUDE.md's web loop is untouched
(web has no social buttons).

**Owner answers.** As recommended. `ios.bundleIdentifier` and `android.package` get set in the
Apple sub-issue; the dev-build workflow (local `expo run:*`, no EAS) is documented there.

---

❓ **Q13 — Documentation updates.** Which docs change and how?

➡️ `docs/backend-setup.md`: replace the "Google / Apple login" checklist with the new console
steps (Google web client + redirect URI; Apple App ID with the capability, a Sign in with Apple
key, no Services ID until web) and the env list; describe the two flows and the local loop.
`.env.example` follows. README auth bullet says what is real. CLAUDE.md gains one sentence
(social sign-in: native Apple ID token, browser Google; no web). The stub-removal issue removes
the "buttons" claim first.

**Owner answers.** Yes.

---

❓ **Q14 — Web design, settled now but not built.** Cookies cross-origin vs same-site deploy vs
ID tokens.

➡️ ID tokens: Google Identity Services (`google.accounts.id` + `renderButton`) and Apple JS
(`usePopup: true`) both hand the browser an ID token client-side; POST it to
`/api/auth/sign-in/social` and receive `set-auth-token` — bearer everywhere, no cookies, no
same-site deploy, no callback. Server changes then: `apple.audience` gains the Services ID
(`APPLE_CLIENT_ID`); Google's web client id already matches. Nothing else.

**Owner answers.** Settled as recommended; explicitly out of scope until web is a product surface.

---

❓ **Q15 — Apple-only users on Android (and provider-only users generally).** No Apple button on
Android: how does an Apple-first user get in?

➡️ Password reset (F6: Better Auth creates the credential account) — requires slice 1's reset
flow and, for relay users, the registered sender domain. If demand appears, the Google browser
mechanism generalises to Apple's web flow on Android (Services ID + generated secret +
HTTPS redirect) with no client rework; not built now.

**Owner answers.** Agreed; hand-off to slice 1 (reset + relay registration).

### Round 4 — the remaining leaves

❓ **Q16 — Stub-removal scope.** Exactly what goes now?

➡️ `SocialButtons` (+ the two SVG marks), the `social` handlers in `login.tsx`/`register.tsx`,
`signInSocial` and its type in `use-auth.ts`, the README "Google/Apple buttons" phrase and the
"Client-side wiring" paragraph in `docs/backend-setup.md` (replaced by a pointer to this outcome).
Keep `AuthProvider`, `provider`, and the server scaffold.

**Owner answers.** Yes — sub-issue 0, independent, ships now.

---

❓ **Q17 — Persisted auth-store change.** `appleUserId` and `provider` values `google`/`apple`.

➡️ Additive; `use-auth` persists without a version, so no migration. Nothing in the domain store
changes; no persist bump.

**Owner answers.** Yes.

---

❓ **Q18 — Abuse and rate limiting.** Anything to add for the new endpoints?

➡️ Nothing: Better Auth's production limiter already covers `/sign-in/social` (3 per 10 s); the
custom `/social/apple` route cannot mint sessions without a valid Apple-signed token, and its
only abusable cost is hammering Apple's token endpoint with junk codes, which Apple throttles.
If slice 1 introduces a Hono-level limiter, `/social/apple` joins its list.

**Owner answers.** Nothing now; coupling noted.

---

❓ **Q19 — Sub-issue split and acceptance.** How many issues, what order?

➡️ Sub-issue 0 (now): remove the stub. Sub-issue 1: server — providers, username derivation,
Apple exchange route, tests, docs, env. Sub-issue 2: Apple on iOS — bundle id, config plugin,
button, flow, credential check, profile copy affordance. Sub-issue 3: Google on iOS + Android —
vendor client handshake, button, callback handling. Sub-issue 4 (owner, wizard-able): console
provisioning.

**Owner answers.** Agreed. Frontier empty.

## Decisions

1. **Defer the slice.** Pick it up after slice 1 (email verification, password reset, account
   deletion) and slices 6–8 have landed, before the first beta with strangers. Every design
   decision below is settled now.
2. **Remove the stub immediately** (sub-issue 0): social buttons, screen handlers, the 501
   `signInSocial`, and the doc claims. The `AuthProvider` type and the inert server scaffold stay.
3. **Scope:** iOS gets Apple + Google; Android gets Google; web gets no social sign-in in v1.
   Apple ships first (own-system + Apple is 4.8-compliant on its own; Google without Apple is not).
4. **Mechanism — hybrid:** Apple via native `expo-apple-authentication` ID tokens; Google via
   Better Auth's browser redirect flow driven by the vendor `@better-auth/expo` client. Bearer
   sessions everywhere (ADR-0001); the Better Auth client is used for one handshake only.
5. **Web design (deferred, settled):** ID-token flow via Google Identity Services and Apple JS
   posting to `/sign-in/social`; no cookies, no same-site deploy.
6. **Account linking:** Better Auth defaults, unmodified — implicit linking only when the
   provider email is verified *and* the local user is verified; unverified password rows block
   social sign-in with `OAUTH_LINK_ERROR`. No `trustedProviders`, no `allowDifferentEmails`, no
   link/unlink settings UI.
7. **No server-side client secrets are stored.** Google keeps its static web-client secret
   (needed by the redirect flow). Apple holds the `.p8` key + team id + key id and mints
   five-minute ES256 JWTs on demand; nothing rotates.
8. **Apple authorization-code exchange at sign-in** via `POST /api/social/apple`, storing the
   refresh token on the account row so deletion (slice 1) can revoke the grant. Exchange failure
   fails the sign-in.
9. **Apple audiences:** production `[bundleId]`; dev `[bundleId, 'host.exp.Exponent']` so Expo Go
   works (throwaway, Expo-team-scoped identities). `clientId` = bundle id until web adds the
   Services ID.
10. **Provisional username** derived server-side in `mapProfileToUser` by a pure, unit-tested
    helper (name → email local-part → `signer-xxxx`); editable in Settings; no forced picker
    (slice 3 owns username semantics).
11. **Timezone:** `signInSocial` PATCHes the detected timezone before `signedIn` flips.
12. **Client flow:** identity adoption before `signedIn` (ADR-0005); `callbackURL: '/'` for
    Google so no callback route exists; cancellation is silent; no nonce; Apple `appleUserId`
    persisted and checked with `getCredentialStateAsync` on launch (`REVOKED` signs out).
13. **UI:** native `AppleAuthenticationButton` (Continue, white-outline, pill radius) above a
    "Continue with Google" pill; platform-gated; both auth screens; error copy keyed on
    `ApiError.code`.
14. **Profile:** one-tap copy of the email line so relay-address users can share their address.
    Invite-by-username/link is not a prerequisite (slice 4).
15. **Provider activation:** Google when web client id + secret exist; Apple when bundle id +
    key trio exist. Production logs a warning if Google is configured without Apple.
16. **Testing:** vitest route tests with per-call provider overrides (no production test hooks);
    Apple exchange tested against a mocked token endpoint; manual loop as in Q12; Google on
    physical devices only against the deployed API (Google forbids raw-IP redirect URIs).
17. **Docs:** backend-setup checklist rewritten, `.env.example`, README, one CLAUDE.md sentence.
18. **Nothing added for rate limiting**; Better Auth's built-in limiter covers `/sign-in/social`.
19. **No schema change, no persist bump.**

## Proposed ADRs

Integrated as ADR-0018 (`docs/adr/0018-social-sign-in-mechanism.md`), ADR-0019
(`docs/adr/0019-implicit-account-linking.md`) and ADR-0020
(`docs/adr/0020-apple-token-exchange.md`), in that order. The drafts below are kept as written.

### ADR draft: Social sign-in keeps bearer sessions — native ID tokens for Apple, a browser redirect for Google, no web flow yet

Date: 2026-09-14
Status: accepted

#### Context

The auth screens scaffold Google/Apple buttons that throw a 501, and the server activates the
providers from env credentials, but no client flow exists. The app's session model is a bearer
token in secure storage (ADR-0001) consumed by a hand-rolled API client, and the domain sync
idiom deliberately has one client stack (ADR-0008). Three integration shapes were on the table:
browser redirects for both providers through Better Auth's callback (the `@better-auth/expo`
server plugin appends the session cookie to app-scheme redirects), native SDK ID tokens for both
(`expo-apple-authentication`, `@react-native-google-signin/google-signin`), or a hybrid.

Facts that decided it: Better Auth's ID-token sign-in returns the session with the same
`set-auth-token` header email sign-in uses, and verifies Apple tokens with Apple's JWKS — no
client secret is involved. `expo-apple-authentication` runs in Expo Go and dev builds, needs no
server callback (so a LAN-IP dev API works), and produces the native sheet Apple steers native
apps toward. Google's free native package is built on a deprecated Android SDK that Google "may
remove … at their discretion", cannot run in Expo Go, and needs an OAuth client per signing
SHA-1; the browser flow through the system browser is Google-sanctioned, needs one static web
client secret, and reuses the Expo server plugin already installed. On web, the callback lands
on the API origin, so a cookie session would need a same-site deployment (Safari and Chrome
block third-party cookies) — the only cookie-free web path is an ID-token flow.

#### Decision

- **Apple:** native. The client obtains an identity token (and, on first authorization, the
  name and an authorization code) and posts it to the server; the server verifies it with
  Apple's keys, audience = the app bundle id (plus `host.exp.Exponent` in dev so Expo Go works),
  and answers with the bearer token. iOS only.
- **Google:** browser redirect. The vendor `@better-auth/expo` client opens the authorization
  proxy in the system browser, the server's `/callback/google` sets the session and the Expo
  plugin hands the cookie back on the app-scheme redirect; the client reads the session token
  from the plugin's `getCookie()`, adopts it as the bearer token and deletes the plugin's copy.
  `callbackURL` is `/`, so no callback route exists. iOS and Android.
- **Sessions stay bearer** for every API call; the Better Auth client is used for one handshake
  and nothing else. Identity adoption precedes `signedIn` (ADR-0005).
- **Web ships no social sign-in.** When web becomes a product surface it uses Google Identity
  Services and Apple JS to obtain ID tokens client-side and posts them to the same endpoint;
  the server then adds the Apple Services ID to the accepted audiences. No cookie session, no
  same-site deployment.
- **Timezone** is PATCHed by the client before the session is announced, mirroring the email
  sign-up body; the username is a server-derived provisional handle (see PRD).

#### Considered options

- **Browser redirect for both.** Rejected: Apple's web flow needs an HTTPS redirect (no local
  API), a Services ID and a client secret, and gives iOS users a web login instead of the native
  sheet; the only thing it bought was one mechanism.
- **Native SDKs for both.** Rejected: the free Google package's deprecation risk, Expo Go
  exclusion and per-keystore SHA-1 registration are ongoing costs for a solo developer; the
  browser flow is the documented alternative Google itself points at (AppAuth-style).
- **Hand-rolling the Google handshake** against the Expo plugin's `cookie` query contract.
  Rejected: the contract and the proxy endpoint are plugin internals; the vendor client and
  server plugin ship in one package and move together.
- **Web via same-site deployment and cookies.** Rejected: contradicts ADR-0001's reason for
  bearer sessions and changes the deploy story for a surface that is not a product surface.

#### Consequences

- iOS builds must carry the Sign in with Apple entitlement (`ios.usesAppleSignIn`, an App ID
  with the capability, a bundle identifier); Android needs `android.package` for the scheme
  intent. Both are set by this slice; dev builds are local `expo run:*` — no EAS.
- Google's redirect URI is the API origin (`/api/auth/callback/google`), which Google requires
  to be HTTPS or `localhost` — never a LAN IP — so Google is exercised on the simulator/emulator
  locally and on devices only against a deployed API. Apple has no such constraint.
- Guideline 4.8 binds Google to Apple on iOS; Apple may ship alone, Google may not.

### ADR draft: Implicit account linking only between verified identities; an unverified password row blocks social sign-in instead of being taken over

Date: 2026-09-14
Status: accepted

#### Context

A user may hold a password account and later tap Google or Apple with the same email. The
classic attack is pre-hijacking: an attacker registers the victim's address with a password
before the victim ever arrives; a later social sign-in that links into that row hands the
attacker a password to the victim's account. Until slice 1 lands email verification, every
password account is unverified, so any linking rule that trusts the local row would link
blindly. Better Auth 1.6.17 links implicitly only when the provider asserts the email as
verified (or the provider is explicitly trusted) **and** the existing local user is verified
(`requireLocalEmailVerified`, default `true`, deprecated toward becoming unconditional);
otherwise it answers `401 OAUTH_LINK_ERROR` and creates nothing. Options were to keep that,
relax it (`requireLocalEmailVerified: false`, which flips the local row to verified on link),
declare Google/Apple trusted providers, or disable implicit linking and add settings UI.

#### Decision

Keep Better Auth's defaults exactly: no `trustedProviders`, no `allowDifferentEmails`, no
relaxation of the local-verification gate, no link/unlink UI. A social sign-in against an
unverified password row is refused with honest copy ("sign in with your password; once your
email is verified, Google/Apple will work too"). The legitimate owner's recourse is the slice-1
password reset, which proves ownership through the mailbox; the squatter's row never gains a
social identity. Social-created users are verified from creation (both providers assert
`email_verified`).

#### Considered options

- **Link and flip verified (`requireLocalEmailVerified: false`).** Rejected: it is the
  pre-hijack, spelled out in Better Auth's own option comment.
- **Trusted providers.** Rejected: Google and Apple already send verified emails; the flag only
  bypasses the provider-side check, which is not the risk.
- **Explicit linking from Settings.** Rejected for v1: it is real UI for a case that resolves
  itself once verification exists; revisit with slice 3's settings work if users ask.
- **Custom takeover logic** (drop the unverified credential on link). Rejected: Better Auth's
  gate already makes it unreachable; custom code would only add a second rule to keep in sync.

#### Consequences

- This slice must land after slice 1's verification: before it, every existing password user
  would be refused social sign-in.
- The reverse direction (a social-first user registering a password) is refused by sign-up with
  `USER_ALREADY_EXISTS`; the register screen's copy, owned by slice 1, points at "sign in
  instead, or reset your password" — which Better Auth turns into a credential account.
- Slice 1's "does verification gate the friends graph?" question gets a free answer for social
  users: they always pass.

### ADR draft: Exchange the Apple authorization code at sign-in so account deletion can revoke the grant

Date: 2026-09-14
Status: accepted

#### Context

Apple's ID-token sign-in needs no client secret: the server verifies the token against Apple's
public keys. But Apple's account-deletion guidance says apps that support Sign in with Apple
"should use the Sign in with Apple REST API to revoke user tokens", and the revoke endpoint
takes a refresh or access token that only the token-endpoint exchange produces — from an
authorization code that is single-use and valid for five minutes. The exchange requires a
client secret: an ES256 JWT signed with the team's `.p8` key, `exp` at most six months out.
Account deletion itself belongs to slice 1.

#### Decision

- The client sends Apple's `authorizationCode` alongside the identity token to
  `POST /api/social/apple` (our Hono route, outside Better Auth's `/api/auth/*` namespace).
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

#### Considered options

- **Skip the exchange; sign-in secret-free.** Rejected: the grant could never be revoked for
  anyone who signed in before an exchange existed, and Apple's guidance is the only concrete
  rule deletion has to meet.
- **Store a six-month secret in env and rotate it.** Rejected: a ticking outage for a solo
  developer; minting on demand from the key costs ten lines and never expires.
- **Exchange at deletion time.** Impossible: codes live five minutes.

#### Consequences

- The `.p8` private key lives in server env (Vercel) like the auth secret; it is never in the
  repo (`*.p8` is already git-ignored).
- Route tests mock `appleid.apple.com`'s token endpoint; the mint helper is unit-tested against
  Apple's documented claim set.
- Google gets no equivalent: Google does not require revocation on deletion.

## CONTEXT.md additions

Add a section after **Pact** (auth vocabulary was absent; only terms this slice makes real):

**Sign-in method**:
The credential a user proves identity with — a password, Google, or Apple. One user may hold
several, all attached to the same account; the server links a social method to an existing user
only when both sides are verified. _Avoid_: "login type", "social account" for the stored row
(Better Auth's row is an `account`; the user is the identity).

**Provisional username**:
The handle the server derives for a social sign-up (from the provider's given name, else the
email local-part, else `signer-xxxx`) so the account is valid before the user picks their own
name in Settings. _Avoid_: "display name" — it is the same `username` field, merely unchosen.

**Relay address**:
The `@privaterelay.appleid.com` address Apple issues when a user hides their email. A real,
unique, forwarding address: friends can invite by it, and the profile card shows it so the user
can share it. Mail to it bounces unless the sender domain is registered with Apple. _Avoid_:
"fake email", "hidden email".

## PRD draft

**Title:** PRD: Google / Apple sign-in — native Apple ID tokens, browser Google, bearer sessions preserved (slice 2)

**Body:**

PRD from the 2026-09-14 grilling session on slice 2 (see `docs/grill-outcomes/2-social-sign-in.md`
for the full record). Decisions are recorded durably in ADR-0018 (social sign-in mechanism),
ADR-0019 (implicit account linking) and ADR-0020 (Apple token exchange); vocabulary additions
in `CONTEXT.md`. **Sequencing:** blocked by slice 1 (email
verification, password reset, account deletion) and scheduled after slices 6–8; sub-issue 0 is
independent and ships now.

### Problem Statement

The auth screens show Google and Apple buttons that do nothing but throw "isn't available yet".
That is a masked frontier of exactly the kind ADR-0004 removed elsewhere. When the feature is
real, three things must be true that the loose plan ("wire the buttons to Better Auth,
native-first via `@better-auth/expo`") does not guarantee: sessions must stay bearer tokens on
every platform; a stranger who registered my email with a password must not inherit my Google
identity (or the reverse); and Apple's rules — Google on iOS requires an Apple-quality
alternative, deletion should revoke Apple's grant, relay addresses bounce unregistered mail —
must be met without a six-month secret somebody forgets to rotate.

### Solution

Now: delete the stub. Later, on the schedule above: Apple signs in natively on iOS with an
identity token (works in Expo Go and dev builds, no server secret at sign-in); Google signs in
through the system browser on iOS and Android via Better Auth's redirect flow driven by the
vendor Expo client; both end in the same bearer token the email flow produces, adopted into the
domain store before the session is announced. Linking follows Better Auth's verified-both-sides
default. The server mints Apple client secrets on demand from the `.p8` key and exchanges the
native authorization code at sign-in so deletion can revoke the grant. Web ships no social
sign-in; its future is an ID-token flow, not cookies.

### User Stories

1. As a new user on iPhone, I want to tap Continue with Apple and land signed in with a usable
   username, so that I never type a password.
2. As a new user on Android, I want Continue with Google to open my system browser's account
   chooser and bring me back signed in, so that sign-up is one consent screen.
3. As a returning social user, I want the same tap to sign me in on any device, so that my
   account follows my identity, not my phone.
4. As a password user whose email is verified, I want a later Google or Apple sign-in to attach
   to my existing account, so that I don't end up with two accounts.
5. As a password user whose email is not yet verified, I want Google/Apple sign-in to refuse
   with honest copy, so that a squatter can never be linked into my identity — and I know to use
   my password instead.
6. As an Apple user who hid my email, I want my relay address visible and copyable on my
   profile, so that friends can still invite me.
7. As an Apple user who first signed in on iPhone, I want password reset to give me a password,
   so that I can sign in on Android or web later. *(slice 1 delivers the reset; Better Auth
   creates the credential.)*
8. As an Apple user who revokes the app in my Apple ID settings, I want the app to sign me out
   on next launch, so that revocation means something.
9. As a user who deletes my account, I want the app to revoke its Apple grant, so that My Pact
   disappears from my Apple ID too. *(slice 1's deletion consumes the token this slice stores.)*
10. As the developer, I want no long-lived provider secrets on the server, so that nothing
    silently expires.
11. As the developer, I want Apple sign-in testable against `npm run api` on my LAN and Google
    testable on the simulator/emulator, so that the local loop stays local.
12. As a web visitor, I want the auth screens not to show buttons that cannot work on web.

### Implementation Decisions

**Schema / migration.** None. Better Auth's `account` table already holds provider ids and
tokens. No persist-version bump; `use-auth` gains the additive `appleUserId` field.

**Server (`server/auth.ts`, `server/env.ts`, new `server/lib/apple.ts`, `server/lib/username.ts`,
new route `server/routes/social.ts`).**
- Google: activate when `GOOGLE_CLIENT_ID` (web client) and `GOOGLE_CLIENT_SECRET` exist;
  `mapProfileToUser: (p) => ({ name: provisionalUsername(p.given_name ?? p.name, p.email) })`.
- Apple: activate when `APPLE_APP_BUNDLE_IDENTIFIER`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`,
  `APPLE_PRIVATE_KEY` exist. `clientId` = bundle id (`APPLE_CLIENT_ID`, the Services ID, is
  optional and web-only), `appBundleIdentifier` = bundle id, `audience` =
  `env.dev ? [bundleId, 'host.exp.Exponent'] : [bundleId]`;
  `mapProfileToUser: (p) => ({ name: provisionalUsername(p.name, p.email) })`. No `clientSecret`.
- `account.accountLinking`: untouched (defaults). No `trustedProviders`.
- `provisionalUsername(name?, email?)`: first whitespace-separated token of `name`, lowercased,
  stripped to `[a-z0-9._-]`; if shorter than 3, the email local-part treated the same way; if
  still shorter than 3, `signer-` + 4 base36 characters; cut at 50. Pure, unit-tested.
- `appleClientSecret({ teamId, keyId, privateKey, clientId })`: ES256 JWT via `jose`
  (already a transitive dependency; add it explicitly), `iss` team id, `sub` client id, `aud`
  `https://appleid.apple.com`, `exp` = now + 5 minutes.
- `POST /api/social/apple` body `{ identityToken, authorizationCode, fullName?: { givenName?,
  familyName? } }`: (1) exchange the code at `https://appleid.apple.com/auth/token` with
  `client_id` = bundle id, `client_secret` = minted JWT, `grant_type=authorization_code`;
  (2) `auth.api.signInSocial({ body: { provider: 'apple', idToken: { token: identityToken,
  accessToken, refreshToken, user: { name: { firstName, lastName } } } }, headers, returnHeaders:
  true })`; (3) respond with Better Auth's body and forward `set-auth-token`. Exchange failure →
  502 `{ error: 'Apple sign-in failed — try again.' }`, no session. Better Auth API errors pass
  through with their status and `code` (`OAUTH_LINK_ERROR`, `INVALID_TOKEN`, …).
- Boot: in production, warn if Google is configured without Apple (App Store 4.8).
- `app.ts`: mount `/social` before the session middleware is irrelevant (it is public); the
  Better Auth handler keeps `/auth/*`. `cors.exposeHeaders` already includes `set-auth-token`.

**Client (`src/lib/api.ts`, new `src/lib/oauth.ts`, `src/store/use-auth.ts`,
`src/components/auth-bits.tsx`, `src/app/_layout.tsx`, `src/screens/profile.tsx`, `app.json`).**
- Dependencies: `expo-apple-authentication`, `expo-network` (required by the Expo client);
  `expo-web-browser`, `expo-linking`, `expo-constants`, `expo-secure-store` already present.
  `app.json`: `ios.bundleIdentifier`, `ios.usesAppleSignIn: true`, plugin
  `expo-apple-authentication`, `android.package`.
- `api.ts`: `signInApple({ identityToken, authorizationCode, fullName })` →
  `POST /social/apple` → `{ token, profile }` via the existing `sessionToken`/`toProfile`.
- `oauth.ts` (native only): `createAuthClient({ baseURL: API_URL, plugins: [expoClient({ scheme:
  'mypact', storagePrefix: 'mypact-oauth', storage: SecureStore })] })`; `signInWithGoogle()`:
  `await authClient.signIn.social({ provider: 'google', callbackURL: '/' })`; read
  `authClient.getCookie()`; parse the `session_token` cookie value (with or without the
  `__Secure-` prefix); `SecureStore.deleteItemAsync('mypact-oauth_cookie')`; return the token or
  `null` on cancel (no cookie).
- `use-auth.signInSocial(provider)`: Apple → `AppleAuthentication.signInAsync({ requestedScopes:
  [FULL_NAME, EMAIL] })` (catch `ERR_REQUEST_CANCELED` → return) → `signInApple` → `updateMe(token,
  { timezone: detectTimezone() })` → `adoptIdentity` → `set({ signedIn: true, email, provider:
  'apple', token, appleUserId: credential.user })`. Google → `signInWithGoogle()` (null → return)
  → `updateMe(timezone)` → `fetchMe` → `adoptIdentity` → `set({ …, provider: 'google' })`.
  `partialize` gains `appleUserId`.
- `_layout.tsx` launch effect: when `provider === 'apple'` and `appleUserId`, call
  `getCredentialStateAsync`; `REVOKED` → `signOut()`; errors ignored.
- `SocialButtons`: iOS → `AppleAuthenticationButton` (`CONTINUE`, `WHITE_OUTLINE`, pill
  `cornerRadius`, height 50, full width) above the Google pill; Android → Google pill; web →
  `null`. Google pill: standard G + "Continue with Google". Screens keep a single `social`
  handler; cancellation shows nothing.
- `errorMessage()` / screens: map `OAUTH_LINK_ERROR`, `PROVIDER_NOT_FOUND`, `USER_EMAIL_NOT_FOUND`
  to the copy in the outcome (Q10).
- Profile card: the email line becomes pressable — copies the address (expo-clipboard is not
  installed; `Clipboard` from `@react-native-clipboard/clipboard` is not either — use
  `expo-clipboard`), with a brief "Copied" state.

**Docs.** `docs/backend-setup.md` checklist rewritten (Google: web client, authorized redirect
URI `<BETTER_AUTH_URL>/api/auth/callback/google`, localhost allowed, LAN IPs not; Apple: App ID
with Sign in with Apple, a Sign in with Apple key → `.p8`, team id, key id; no Services ID until
web; the Expo Go audience note; the local loop). `.env.example` updated. README auth bullet.
CLAUDE.md one sentence.

### Testing Decisions

A good test exercises external behaviour at a seam: call the route, assert status and shape,
then assert the observable follow-up (a working bearer token, an account row).

- **Route tests over local Postgres** (prior art: friends/pacts route tests). Activate both
  providers in the test env (`vitest.config.ts` `test.env` with dummy ids) and, per test,
  override the live provider's `options.verifyIdToken` / `options.getUserInfo` (Better Auth
  reads them per call) — no test hooks in production code. Cases: first social sign-in creates a
  user with `emailVerified: true`, a provisional username, and a `set-auth-token` that
  authenticates `GET /users/me`; a second sign-in with the same subject reuses the user; an
  unverified password user at the same email → 401 `OAUTH_LINK_ERROR` and no new `account` row;
  a verified password user → linked `account` row and a session; `POST /social/apple` with a
  mocked token endpoint stores `refreshToken` on the account and forwards `set-auth-token`; a
  failed exchange → 502 and no session; `fullName` reaches the username derivation.
- **Pure unit tests**: `provisionalUsername` (name, email fallback, relay-style local part,
  length bounds, charset), `appleClientSecret` claims and five-minute expiry.
- **Manual**: Apple in Expo Go and a local dev build against `http://<lan-ip>:8787`; Google on the
  iOS Simulator and an Android emulator with `EXPO_PUBLIC_API_URL=http://localhost:8787` (Android:
  `adb reverse tcp:8787 tcp:8787`), and on a physical device only against the deployed API.
  Two-account linking checks per CLAUDE.md.

### Acceptance Criteria

- Sub-issue 0: no social buttons render anywhere; `signInSocial` is gone; README and
  backend-setup no longer claim buttons; `tsc`, lint and tests green.
- iOS: Continue with Apple signs a new user in with a valid username and the device timezone
  stored; a repeat sign-in reuses the user; revoking in Apple ID settings signs the user out on
  next launch; the Apple `account` row carries a refresh token.
- iOS + Android: Continue with Google completes in the system browser and returns signed in;
  cancelling shows no error; no `mypact-oauth_cookie` remains in secure storage afterwards.
- Linking: an unverified password account at the same email is refused with the specified copy;
  a verified one links and both methods sign into one user.
- Web renders no social buttons.
- Every API call still uses `Authorization: Bearer`; no cookie is ever sent from the client.
- Production boot without Apple but with Google logs the 4.8 warning.
- All route/unit tests above pass; `npx tsc --noEmit` and `npx expo lint` are clean.

### Suggested sub-issue split

0. **Remove the social sign-in stub** (independent; ship now).
1. **Server: providers, provisional username, Apple exchange route, tests, docs** — blocked by
   slice 1's verification landing.
2. **Apple on iOS** — bundle id + entitlement, native button, `signInSocial('apple')`,
   credential-state check, profile copy affordance, Expo Go audience note.
3. **Google on iOS + Android** — `android.package`, vendor client handshake, Google pill,
   cancel handling; blocked by 2 on iOS (4.8).
4. **Console provisioning (owner)** — Google web client + redirect URIs; Apple App ID capability +
   key; Vercel env vars. A wizard-able checklist, not agent work.

### Out of Scope

- Web social sign-in (design settled: ID tokens via GIS / Apple JS).
- Apple on Android (escape hatch: slice-1 password reset; mechanism generalises if wanted).
- Link/unlink from Settings; username picker at first social sign-in (slice 3); invite by
  username or link (slice 4); the register screen's "already exists" copy (slice 1).
- Account deletion and the Apple revoke call itself (slice 1 consumes the stored token).
- Rate limiting beyond Better Auth's built-in limiter.

### Further Notes

- Better Auth's linking gate is the security boundary; do not relax `requireLocalEmailVerified`
  or add `trustedProviders` without reopening the linking ADR.
- Expo Go Apple identities are Expo-team-scoped: a person who tests in Expo Go and later in a
  dev build becomes two users in the dev database. Throwaway by design.
- Use the CONTEXT.md vocabulary: sign-in method, provisional username, relay address.

## Outcome paragraph

**Outcome:** grilled to nineteen decisions and deferred on purpose: the slice waits for slice 1
(verification, password reset, deletion) and the 6–8 chain, and is picked up before the first
beta with strangers — but every design is settled now, and the lying stub is deleted immediately.
ADR-0018/0019/0020 record the durable parts. Mechanism: Apple signs in natively on iOS with an
identity token (Expo-Go-testable, no secret at sign-in, works against a LAN-IP API); Google
signs in through the system browser on iOS and Android via Better Auth's redirect flow driven by
the vendor Expo client, whose cookie is read once and discarded — sessions stay bearer tokens
everywhere (ADR-0001) and the Better Auth client never touches domain calls. Web ships nothing;
its settled future is ID tokens, not cookies. Linking keeps Better Auth's verified-both-sides
default: an unverified password row blocks social sign-in with honest copy instead of being
taken over — which is exactly why verification must land first. No secret rotates: the server
holds the `.p8` and mints five-minute Apple secrets on demand, exchanging the native
authorization code at sign-in so slice 1's deletion can revoke the grant. Usernames are
server-derived provisional handles; the timezone is PATCHed before `signedIn` flips; relay-address
users get a copyable email line. Guideline 4.8 binds Google to Apple on iOS, so Apple ships
first. Feeds slice 1: verification gating, reset for social-only users, Apple revoke in
`beforeDelete`, relay-domain registration for outbound mail. Feeds slice 3: the provisional
username. Feeds slice 4: invite-by-username as the relay answer.

## Hand-offs

- **Slice 1 (auth hardening)** — hard prerequisites for this slice: (a) email verification, so
  existing password users become linkable; decide whether verification gates the friends graph
  knowing social users are verified from creation; (b) password reset — Better Auth creates a
  credential account for social-only users, which is the escape hatch for Apple-first users on
  Android/web; (c) account deletion with `user.deleteUser.beforeDelete` calling Apple's
  `/auth/revoke` with the refresh token this slice stores (best-effort), using the shared secret
  minting helper; (d) the email transport must register its sender domain with Apple's private
  relay service or relay users never receive verification/reset mail; (e) the register screen's
  `USER_ALREADY_EXISTS` copy should point at "sign in instead, or reset your password"; (f) if a
  Hono-level rate limiter is added, include `POST /social/apple`; (g) session expiry defaults
  (7 days / 1-day `updateAge`) apply uniformly to social sessions; (h) the stub removal
  (sub-issue 0) touches `use-auth.ts` and both auth screens — land it before or with slice 1's
  edits to avoid conflicts.
- **Slice 3 (profile & settings)** — provisional usernames arrive from social sign-ups; if
  usernames become unique handles, add the first-sign-in picker there. `tintIndex` for social
  sign-ups can be assigned in `mapProfileToUser` if slice 3 chooses server assignment.
- **Slice 4 (friends)** — relay-address users are invitable only by their relay address; the
  copyable email line is the v1 bridge; invite-by-username or link is the real answer and also
  addresses enumeration.
- **Web, whenever it becomes a product surface** — ID-token flow (GIS + Apple JS) to
  `/sign-in/social`; server adds the Services ID to Apple's audience list. No cookie work.
- **Ops** — Google console: web client only (redirect URI on the API origin, localhost for dev);
  Apple: App ID capability + one Sign in with Apple key; Vercel env: `APPLE_TEAM_ID`,
  `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY`, `APPLE_APP_BUNDLE_IDENTIFIER`, Google id + secret. First
  local dev build of the repo happens in this slice (`npx expo run:ios|android`, no EAS).

## Integrated

Integrated 2026-09-14.

- ADR-0018 social-sign-in-mechanism (was draft-2-social-sign-in-mechanism)
- ADR-0019 implicit-account-linking (was draft-2-implicit-account-linking)
- ADR-0020 apple-token-exchange (was draft-2-apple-token-exchange)
- No earlier ADR is amended. ADR-0018 cross-references ADR-0019; ADR-0020
  cross-references ADR-0018.
- CONTEXT.md: Sign-in method, Provisional username, Relay address added under
  the existing `## Account` section (the outcome proposed a new section after
  Pact because auth vocabulary was absent at grill time; slice 1's integration
  created `## Account` first, so the terms merge there).
- PRD #26 — labelled `ready-for-human`, not `ready-for-agent`: Decision 1
  defers the slice behind slice 1 (#22: #23 verification, #24 reset, #25
  deletion) and slices 6–8, and sub-issue 4 is owner-only console work.
- Sub-issues: #27 (0 — remove the stub, `ready-for-agent`, ships now),
  #28 (1 — server, `ready-for-agent`, blocked by #23), #29 (2 — Apple on
  iOS, `ready-for-agent`, blocked by #28 + #31), #30 (3 — Google on iOS +
  Android, `ready-for-agent`, blocked by #28/#29 + #31), #31 (4 — owner
  console provisioning, `ready-for-human`).
- Label `ready-for-human` was created in the tracker (it did not exist).
- docs/grill-prompts.md §2 marked ✅ COMPLETED 2026-09-14 with the outcome
  paragraph.
- Next free ADR number: 0021.
