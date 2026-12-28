# ADR 0014: Email-proven actions use one-time codes, never links

Date: 2026-09-14
Status: accepted
Changed by ADR-0032: password reset is built, with a link instead of a code.
Deferred by ADR-0031: accepted, not scheduled — ships with slice 1 (#22) before the first beta with anyone outside the owner's circle, or on the first real password-reset request.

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
