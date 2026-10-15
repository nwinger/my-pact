# ADR 0026: Profile writes are server-confirmed, the device owns only the timezone, and server-owned fields are dealt at creation

Date: 2026-09-14
Status: accepted
Deferred by ADR-0031: accepted, not scheduled — ships with slice 3 (#39) when a real user hits one of its gaps, or bundled with slice 1. The Ledger (slice 6) relies only on the timezone the device already PATCHes on launch.
Extends ADR-0012 (the stored timezone is "device-owned, PATCHed on every launch").

## Context

The profile slice is real (`GET/PATCH /users/me`) but its writes are not:
Settings updates the local store and fires `updateMe(...).catch(() => {})`, so
a failed save survives until the next launch's `fetchMe` silently reverts it.
The timezone runs the other way round — `_layout.tsx` adopts the *device*
zone over the server's before the PATCH is even sent, then forgets the PATCH —
so a device can believe a zone the server never received. That gap grew
teeth with slices 6 and 7: the stored zone is the clock of record for open and
closed days (ADR-0012) and the Sweep judges by it for users who never open the
app (ADR-0013, ADR-0021); both slices handed this one
"the reliability the launch PATCH deserves". The profile is refetched only at
launch, so a second device never learns a changed preference or address until
restarted. And `tintIndex` — the avatar colour every friend sees — is
`input: false` at sign-up and absent from PATCH, so every real user renders
tint 0.

Facts that shaped the fix: the domain sync idiom is hand-rolled zustand
actions that await the API and adopt the result (ADR-0008); ADR-0011 fixed
the refetch cadence at launch, foreground, tab focus and after mutations;
Better Auth's `databaseHooks.user.create.before` may amend the row for every
creation path (email and OAuth alike), its merged data bypasses `input`
filtering, and `input: false` blocks `mapProfileToUser` too — so a hook is
the only server-side home for a value social sign-ups must also get. The
OAuth path passes no user id into the hook; the email is present on both.

## Decision

- **Server-confirmed writes.** `updateProfile(patch)` awaits `PATCH
  /users/me`, adopts the returned profile, and throws `ApiError` to the
  screen. No optimistic profile write; an inline error keeps what was typed;
  a control shows the server's value and is disabled while its save is in
  flight. Across devices the newest write wins per field.
- **The device owns the timezone; the server holds it.** PATCH stays the
  only channel. On launch and on foreground — the zone changes while the app
  is backgrounded — after the profile refetch, a device zone differing from
  the stored one is PATCHed and adopted only from the response; a failed
  PATCH leaves the server's zone in place and retries next time. The check
  runs before the Sweep trigger, so no day is judged in a zone the phone has
  left. There is no manual picker.
- **The profile refetches with the graphs.** `refreshMe` (never throws,
  in-flight guard) joins the ADR-0011 cadence: launch, foreground, after
  mutations. Never polling.
- **Server-owned fields are dealt at creation.** `tintIndex` is assigned
  once in `databaseHooks.user.create.before` as `tintFor(email)` — FNV-1a
  over the lowercase address modulo the five-tint palette — for every sign-in
  method, stored on the row, never PATCHable. Tombstones reset to 0
  (ADR-0016). The same hook normalizes the display name
  (ADR-0025).

## Considered options

- **Explicit Save button, or toast-and-revert on failure.** Rejected: the
  friends and pacts screens already wait for the server without a Save
  button; a toast after a silent revert still leaves two truths for a while.
- **Optimistic writes with a retry queue.** Rejected: an outbox for a
  preference screen — the same machinery ADR-0012 declined for seals.
- **Timezone as a request header instead of PATCH.** Rejected: every request
  becomes a write and "stored zone", which ledger rows and the cron read,
  loses its meaning.
- **Tint from `mapProfileToUser`, at random, or user-picked.** Rejected: the
  first cannot set an `input: false` field and covers one sign-in method;
  the second is untestable for no gain; the third is a picker and a PATCH
  field for a colour nobody has asked to choose — one PATCH field away if
  they do.

## Consequences

- ADR-0012's accepted 409 window ("a device whose zone changed before the
  launch PATCH landed") shrinks to the in-flight moment, and its "PATCHed on
  every launch" reads "on launch and foreground, adopted once confirmed".
- No persist-version bump: everything the profile carries is re-adopted from
  the server at every launch.
- `auth.test.ts` asserts `tintFor(email)` through the real sign-up handler;
  `seedUser` bypasses hooks, so seeded rows stay tint 0.
- Slice 2's social sign-in inherits both hook effects for free and must make
  its provisional username pass `normalizeUsername` or fall through to the
  next candidate.
