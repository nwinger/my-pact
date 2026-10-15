# ADR 0025: A username is a display name, not a handle — no uniqueness, no lookup by name, no `@`

Date: 2026-09-14
Status: accepted
Deferred by ADR-0031: accepted, not scheduled — ships with slice 3 (#39) when a real user hits one of its gaps, or bundled with slice 1.

## Context

The profile card renders `@{username}`, the register placeholder promises "how
friends will know you", and the client lowercases the name before saving — the
field is styled as a handle. Nothing enforces one: `PATCH /users/me` checks
only length, `user.name` has no uniqueness, and no flow reads a username to
find anyone — witnesses are found by email (ADR-0010 declined a lookup endpoint
and invite links). Three decisions elsewhere lean on this one: slice 2 derives a
provisional username for social sign-ups and points at invite-by-username as
the answer to Apple relay addresses; slice 4 sketched lookup-by-handle beside
lookup-by-email; ADR-0016 requires that any uniqueness index exclude tombstones,
which are all named `deleted`. Slice 8 will name people in notification copy.

A real handle costs a case-insensitive partial unique index on a table the
Better Auth CLI regenerates (a hand-written migration outside drizzle-kit's
snapshot, or the `username` plugin's second unique column with its
`^[a-zA-Z0-9_.]+$` rule), a "taken" path at sign-up and PATCH, a picker for
provisional names, and a public existence oracle by handle — a new
enumeration surface ADR-0010 tolerates for email only because that lookup is
authenticated and already disclosed at sign-up.

## Decision

A username is a **display name**: the label a person is shown by on their
profile, on pacts they create or keep, and in notices.

- 3–50 characters after trimming and collapsing internal whitespace, counted
  in code points; any case or script; control characters refused. One pure
  helper, `normalizeUsername` in `server/lib/username.ts`, applies the rule in
  `PATCH /users/me` and in `databaseHooks.user.create.before` — raw API
  sign-ups and social provisional names are held to the same rule, and the
  hook aborts with `APIError` when it fails.
- Not unique. Two friends may share a name; a reader tells them apart by the
  pact, the avatar tint and the email on the friend row. Notification copy
  uses the name as a label inside a message only the contract's parties
  receive — "Sam missed a day" is unambiguous to Sam's keeper.
- `deleted` (case-insensitive) is reserved, so a living user can never render
  like an anonymized account (ADR-0016).
- No `@` anywhere; the client stops lowercasing; register keeps its courtesy
  length check.
- No lookup-by-name, no first-sign-in picker, no `username` plugin.

## Considered options

- **Unique handle, hand-rolled** (`lower(name) WHERE deleted_at IS NULL`).
  Rejected: infrastructure and a new enumeration surface for a lookup nobody
  has asked for; the index lives on a CLI-generated table.
- **Better Auth's `username` plugin.** Rejected: a second column, a stricter
  character rule than a name needs, and sign-in by username — none of it
  wanted.
- **Handle-shaped but not unique.** Rejected: invites the assumption without
  the guarantee.

## Consequences

- Slice 4's "lookup-by-handle beside lookup-by-email" and ADR-0016's
  tombstone-index note are moot; slice 2's relay-address bridge stays the
  copyable email line, and its provisional username may keep the provider's
  capitalisation.
- Slice 8's copy names people by display name, never with an `@`.
- If invite-by-name is ever wanted, the path is the `username` plugin as a
  *separate* unique column beside this display name — this ADR is about the
  field that exists, not a ban on handles.
