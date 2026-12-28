# ADR 0016: Deleting an account anonymizes the user and severs its contracts; witnessed contracts stay

Date: 2026-09-14
Status: accepted
Changed by ADR-0032: deletion is built, and erases the person's own pacts and friendships.
Deferred by ADR-0031: accepted, not scheduled — ships with slice 1 (#22) before the first beta with anyone outside the owner's circle, or on the first real password-reset request.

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
