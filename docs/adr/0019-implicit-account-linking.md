# ADR 0019: Implicit account linking only between verified identities; an unverified password row blocks social sign-in instead of being taken over

Date: 2026-09-14
Status: accepted
Changed by ADR-0032: accounts join by themselves only when both sides have confirmed the address.
Deferred by ADR-0031: accepted, not scheduled — ships with slice 2 (#26) after slice 1, before store submission.

## Context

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

## Decision

Keep Better Auth's defaults exactly: no `trustedProviders`, no `allowDifferentEmails`, no
relaxation of the local-verification gate, no link/unlink UI. A social sign-in against an
unverified password row is refused with honest copy ("sign in with your password; once your
email is verified, Google/Apple will work too"). The legitimate owner's recourse is the slice-1
password reset, which proves ownership through the mailbox; the squatter's row never gains a
social identity. Social-created users are verified from creation (both providers assert
`email_verified`).

## Considered options

- **Link and flip verified (`requireLocalEmailVerified: false`).** Rejected: it is the
  pre-hijack, spelled out in Better Auth's own option comment.
- **Trusted providers.** Rejected: Google and Apple already send verified emails; the flag only
  bypasses the provider-side check, which is not the risk.
- **Explicit linking from Settings.** Rejected for v1: it is real UI for a case that resolves
  itself once verification exists; revisit with slice 3's settings work if users ask.
- **Custom takeover logic** (drop the unverified credential on link). Rejected: Better Auth's
  gate already makes it unreachable; custom code would only add a second rule to keep in sync.

## Consequences

- This slice must land after slice 1's verification: before it, every existing password user
  would be refused social sign-in.
- The reverse direction (a social-first user registering a password) is refused by sign-up with
  `USER_ALREADY_EXISTS`; the register screen's copy, owned by slice 1, points at "sign in
  instead, or reset your password" — which Better Auth turns into a credential account.
- Slice 1's "does verification gate the friends graph?" question gets a free answer for social
  users: they always pass.
