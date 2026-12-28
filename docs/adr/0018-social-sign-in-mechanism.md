# ADR 0018: Social sign-in keeps bearer sessions — native ID tokens for Apple, a browser redirect for Google, no web flow yet

Date: 2026-09-14
Status: accepted
Changed by ADR-0032: built for the native apps, with ID tokens for Google too and a web page for Apple on Android.
Deferred by ADR-0031: accepted, not scheduled — ships with slice 2 (#26) after slice 1, before store submission. #27 (delete the stub) is not deferred.

## Context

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

## Decision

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
  sign-up body; the username is a server-derived provisional handle (see the slice-2 PRD, and ADR-0019 for linking).

## Considered options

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

## Consequences

- iOS builds must carry the Sign in with Apple entitlement (`ios.usesAppleSignIn`, an App ID
  with the capability, a bundle identifier); Android needs `android.package` for the scheme
  intent. Both are set by this slice; dev builds are local `expo run:*` — no EAS.
- Google's redirect URI is the API origin (`/api/auth/callback/google`), which Google requires
  to be HTTPS or `localhost` — never a LAN IP — so Google is exercised on the simulator/emulator
  locally and on devices only against a deployed API. Apple has no such constraint.
- Guideline 4.8 binds Google to Apple on iOS; Apple may ship alone, Google may not.
