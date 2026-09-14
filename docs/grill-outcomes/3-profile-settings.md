# Grill outcome — slice 3: profile & settings, closing the real slice's gaps

Date: 2026-09-14. Self-answered grilling per `AGENT-BRIEF.md`: the interviewer
and the owner are the same agent; every fact below was read from code, the
installed `better-auth@1.6.17` source, or vendor docs (cited inline). Binding
prior inputs: the slice 5 and 10 outcomes, ADR-0001…0017, the integrated
slice 4 (`4-friends-edges.md`) and slice 6 (`6-check-ins.md`) outcomes, and
slice 1 (`1-auth-hardening.md`), whose hand-off assigns two things here:
change-email through the OTP plugin with `verifyCurrentEmail`, and
tombstone-aware handles *if* usernames become unique. Slices 2 (ADR-0018…0020)
and 7 (ADR-0021/0022) were being integrated concurrently and are referenced by
number (slug at grill time); slice 7's hand-off to this slice is "the stored timezone
now decides deadlines for users who never open the app — the fire-and-forget
launch PATCH deserves the reliability".

Grounding facts that drove the tree (all verified):

- **Server.** `PATCH /users/me` (`server/routes/users.ts`) accepts `username`
  (3–50 after trim; no character rule, no lowercasing), `timezone` (checked
  with `Intl.DateTimeFormat`) and `notificationTime` (`HH:MM`); unknown keys
  are ignored, an empty patch is 400. `profile()` (`routes/shared.ts`) reads
  `tintIndex ?? 0`. `server/auth.ts` declares `timezone` (`input: true`),
  `notificationTime` and `tintIndex` (`input: false`); nothing anywhere sets
  `tintIndex`, so every real user renders tint 0 (butter). Pacts pick a
  rotating tint at creation (`pacts.length % 5`, `use-store.ts:256`).
- **Client.** `settings.tsx` writes `updateProfile` locally and fires
  `updateMe(...).catch(() => {})`; a failed PATCH is silently reverted by the
  next launch's `fetchMe`. `_layout.tsx` fetches the profile at launch only,
  adopts it with the *device* zone overriding the server's
  (`adoptIdentity({ ...p, timezone: detectTimezone() })`) and PATCHes the
  zone fire-and-forget when they differ. `remindersEnabled` is a persisted
  store slice (default `true`, `partialize`d); `syncDailyReminder` schedules
  one local notification (no-op on web and Android Expo Go). The `@` prefix
  appears exactly once (`profile.tsx:119`); every other site renders the
  bare name. Register and Settings lowercase the username client-side.
  `useAuth.email` and `useAuth.provider` are persisted and read nowhere.
- **Better Auth 1.6.17 — email change.** `emailOTP` has
  `changeEmail: { enabled, verifyCurrentEmail }` (both default false).
  `POST /email-otp/request-email-change { newEmail, otp? }` runs under
  `sensitiveSessionMiddleware` (a live session with the cookie cache off —
  no freshness requirement, `api/routes/session.mjs:326`); with
  `verifyCurrentEmail` the `otp` must be a code issued for the identifier
  `email-verification-otp-<currentEmail>` — i.e. obtained with
  `send-verification-otp { email: current, type: 'email-verification' }`,
  which needs no session and sends because the user exists — and it is
  consumed atomically on success (single-use). A `change-email-otp-
  <current>-<new>` code is then mailed to the new address, **unless the new
  address already belongs to a user**, in which case the row is deleted and
  `{ success: true }` is returned silently. `POST /email-otp/change-email
  { newEmail, otp }` verifies the code, answers 400 "Email already in use"
  (disclosure is safe — the caller proved the inbox), updates `email` and
  sets `emailVerified: true`, and re-issues the session cookie for the
  *same* token (the bearer plugin re-emits `set-auth-token`); other
  sessions are untouched. Both routes carry built-in 3-per-60s rules.
- **Better Auth — password change.** `POST /change-password
  { currentPassword, newPassword, revokeOtherSessions }`
  (`api/routes/update-user.mjs`): `sensitiveSessionMiddleware`; verifies
  against the credential account (`CREDENTIAL_ACCOUNT_NOT_FOUND` for
  social-only users); with `revokeOtherSessions: true` it deletes **every**
  session of the user — the current one included — creates a new session and
  returns `{ token, user }` (also via `set-auth-token`). Built-in 3-per-10s.
- **Better Auth — creation hooks.** `databaseHooks.user.create.before(user,
  ctx)` may return `{ data }` to amend the row or throw `APIError` to abort
  (docs `concepts/database.mdx`; `db/with-hooks.mjs` merges the returned data
  and passes it straight to `adapter.create`, so `input: false` fields can be
  set there). Email sign-up mints the user id *before* `createUser`
  (`api/routes/sign-up.mjs:176`); the OAuth path
  (`oauth2/link-account.mjs:92`) strips the provider id and passes none, so
  the hook sees an `email` on both paths but an `id` on one.
  `additionalFields.input: false` blocks API input **and** `mapProfileToUser`
  (docs `concepts/database.mdx`). `input` and `returned` are independent.
- **Better Auth — handles.** The `username` plugin adds a second, unique
  `username` column plus `displayUsername`, validator `^[a-zA-Z0-9_.]+$`,
  3–30 characters, sign-in by username and `/is-username-available`;
  `additionalFields.unique: true` exists but yields a full (non-partial)
  constraint, which ADR-0016's `name = 'deleted'` tombstones would break at
  the second deletion. `user` is CLI-generated (`npm run auth:schema`), so a
  hand-added partial index dies on regeneration unless it lives in a custom
  SQL migration outside drizzle-kit's snapshot.
- **Queued work this slice must fit around.** #23 adds `emailVerified` to
  `profile()`/`ApiProfile`/`User`, `requestVerificationCode(token)`,
  `verifyEmailCode`, the `verify-email` modal, the 401 seam and the mailer
  with a `change-email` subject; #25 adds the Danger-zone delete sheet to
  `settings.tsx`; #17 adds launch/foreground graph refetch to `_layout.tsx`;
  #21 replaces `runReconcile` with `runSweep`; slice 2 (deferred) derives a
  provisional username in `mapProfileToUser` and PATCHes the timezone before
  `signedIn` flips.
- **Test harness.** `seedUser` inserts rows directly (creation hooks
  bypassed), `asUser` mocks `getSession`; `server/routes/auth.test.ts` (#23)
  drives Better Auth's real handler with real tokens.

## Rounds

### Round 1 — the root frontier

❓ **Q1** - **Sequencing and scope**: the slice has two halves with different
prerequisites. The profile half (username semantics, save reliability,
`tintIndex`, `remindersEnabled`, timezone sync) needs nothing from slice 1;
the account half (change email, change password, the verified state) needs
#23's `emailOTP` plugin and mailer, and edits the same `settings.tsx` that
#25's delete sheet lands in. (a) one issue after slice 1; (b) split so the
profile half ships now and the account half follows #23/#25; (c) wait for
slice 2 as well, since it hands over provisional usernames.

➡️ (b). The cron (slice 7) reads the stored timezone for users who never open
the app, and the launch PATCH that keeps it true is fire-and-forget today —
that reliability should not queue behind mail delivery. Slice 2 is deferred by
its own decision; its provisional username merely has to satisfy whatever rule
this slice sets, which is a hand-off, not a dependency.

---

❓ **Q2** - **Username: unique handle or display name?** The profile card
renders `@{username}`, the register placeholder says "how friends will know
you", and the client lowercases — it is *styled* as a handle. But the server
enforces only length, friend flows key on email by decision (ADR-0010 declined
a lookup endpoint and invite links), and nothing reads a username to find
anyone. A real handle costs: a case-insensitive partial unique index
(`lower(name) WHERE deleted_at IS NULL`, ADR-0016's tombstone rule) on a
CLI-generated table — a custom SQL migration or Better Auth's `username`
plugin with its second column; a "taken" path at sign-up and PATCH; a picker
for slice 2's provisional names; and a public existence oracle by handle, which
ADR-0010 treats as a bounded risk only because the email lookup is
authenticated and already disclosed at sign-up. Its one benefit is
lookup-by-handle — slice 2's answer to Apple relay addresses, deferred with
slice 2 itself. Notification copy (slice 8) will say "nicklas missed a day" to
the pact's own parties, who know which Nicklas from the pact. (a) unique
handle, hand-rolled; (b) unique handle via the `username` plugin; (c) display
name: not unique, no `@`, any case; (d) handle-shaped but not unique.

➡️ (c). Push back on the prompt's framing: uniqueness is cosmetic today *and*
after push, because a name is a label in a message only the contract's parties
receive; ambiguity between two friends called Sam is resolved by the pact, the
avatar tint and the email on the friend row, not by a suffix. (d) is the worst
of both — it invites the assumption without the guarantee.

---

❓ **Q3** - **Save-failure UX**: (a) keep blur-save, add a toast and revert on
failure; (b) an explicit Save button; (c) optimistic writes with a retry
queue; (d) the ADR-0008 idiom the friends and pacts actions already use —
`updateProfile` becomes an awaited server mutation that adopts the returned
profile and throws to the screen; no optimistic profile write; the UI shows
the server's truth and an inline error keeps what was typed. Multi-device
last-write-wins on `notificationTime`: the newest tap wins per field, and the
other device catches up on its next profile refetch.

➡️ (d). A settings round-trip is a few hundred milliseconds; the friends
screen already waits for accept/decline without optimism. Per-field LWW is
the right semantics for a person's own preference — there is nothing to merge.

---

❓ **Q4** - **`tintIndex` ownership**: friends see the avatar tint, so it must
be one value per user, held server-side. (a) server-assigned once at creation
in `databaseHooks.user.create.before` — one hook covers email *and* social
sign-ups (`createOAuthUser` runs the same hook; `input: false` blocks
`mapProfileToUser`, so slice 2's suggestion of assigning it there cannot
work); derived from a hash of the lowercase email because the OAuth path has
no id before insert; never PATCHable. (b) user-picked: a PATCH field plus a
five-swatch picker. (c) both.

➡️ (a). It closes the bug in one pure function and one hook, is deterministic
(tests through the real handler can assert `tintFor(email)`), and keeps the
door open: a picker later is one PATCH field. No backfill of existing rows —
they stay tint 0 and local databases can be reset.

---

❓ **Q5** - **Why keep timezone in PATCH if the device always overwrites it?**
Because PATCH is the only channel there is: the device is the sole source of
the zone (no manual picker, by decision — CLAUDE.md) and the server is the
judge (ADR-0012: "the server clock and the user's stored IANA timezone"), so
the zone has to travel device → server, and PATCH is that trip. What is wrong
today is the *direction of trust*: the client overwrites its own copy before
the server confirms, then fires the PATCH and forgets it — so a device can
believe a zone the server never received, which is exactly ADR-0012's accepted
409 window and slice 7's reliability worry. (a) status quo; (b)
server-confirmed sync on launch **and foreground** (the zone changes while
you travel, i.e. while the app is backgrounded): after the profile refetch,
compare `detectTimezone()` with the server's stored zone, PATCH when
different, adopt only the returned profile; on failure keep the server's and
retry next foreground; (c) drop PATCH and send the zone as a request header.

➡️ (b). (c) would make every request a write and blur "stored zone", which
the ledger rows and the cron read. Keep it automatic and silent: a travelling
user's days follow their phone, as CLAUDE.md promises.

---

❓ **Q6** - **Profile refetch cadence**: the profile is read once, at launch.
With per-field LWW, an email change, and slice 1's `emailVerified` all
arriving from the server, when does a device learn? (a) launch only; (b) join
ADR-0011's cadence — launch, foreground, after mutations (the PATCH response
is adopted) — via a `refreshMe` refresher in the friends idiom (never throws,
in-flight guard); (c) poll.

➡️ (b). One GET where two already fire; never (c).

---

❓ **Q7** - **`remindersEnabled` — sync it, and with what scope?** The server
knows *when* (`notificationTime`, `timezone`) but not *whether*. Storage: (a)
per device, alongside the future push-token row; (b) per account, a Better
Auth additional field on `user` (`boolean`, default `true`, `input: false`,
PATCHable through our route), read from the profile like every other
preference. Scope: (i) the daily reminder only; (ii) every push; (iii) two
toggles now.

➡️ (b) + (i). The daily reminder is one nudge per *person*, sent once and
delivered wherever they are signed in; the flag is intent, and delivery
capability (OS permission, a token) is a device's business — slice 9's table.
Scope stays narrow: a reminder is a convenience the user schedules; a miss,
a settlement, a request or a proposal is the contract speaking — the product's
premise is being witnessed, and the OS permission is the blanket switch for
anyone who wants silence. If slice 9 wants an opt-out for accountability
pushes it gets its own field with its own name.

---

❓ **Q8** - **Email change — where and how**: slice 1 fixed the mechanism
(`changeEmail: { enabled: true, verifyCurrentEmail: true }`); what remains is
the surface. Facts: the current-inbox code is single-use, so a "resend" at the
second step means proving the current inbox again; the request answers
silently when the new address is taken, and loudly at the final step; the
session survives the change. (a) inline in Settings; (b) a modal route
`change-email` in the signed-in stack, two steps, opened from an "Account"
section that shows the address and its verified state.

➡️ (b), mirroring #23's `verify-email` modal: code-typing flows are modal
routes. Step 1: "First, a code goes to {current}" → Send code → code + new
address → Continue (`request-email-change`). Step 2: "Now check {new}" → code
→ Change email (`change-email`), then `refreshMe`. Honest copy for the silent
case: "Nothing arriving? That address may already belong to an account." A
"Start over" link instead of "Resend" at step 2.

---

❓ **Q9** - **Change password**: slice 1 handed over core `POST
/auth/change-password` with `revokeOtherSessions: true` and the 8-character
minimum. Verified: that call deletes *every* session including the caller's
and returns a fresh `token`, so the client must swap its stored bearer token
or sign itself out. Social-only accounts have no credential row and get
`CREDENTIAL_ACCOUNT_NOT_FOUND`. (a) a `change-password` sheet in the Account
section with current + new password, shown for password sessions
(`useAuth.provider === 'password'`), adopting the returned token; (b) same
plus a confirm field; (c) route the user through Forgot password instead.

➡️ (a). Single-form confirmations are sheets (#25's delete sheet is the
precedent); register and reset have no confirm field either, and a typo is
recoverable through Forgot password. Other devices sign out on their next
request through the #23 seam — say so in the copy.

---

❓ **Q10** - **Deletion and sign-out placement; "sign out everywhere"**: #25
puts "Delete my account" in the Danger zone with a password sheet; slice 1
offered `revoke-other-sessions`.

➡️ Keep both in the Danger zone exactly as #25 ships them. No "sign out
everywhere": password change already revokes other devices and deletion
revokes all — a third button for a seven-endpoint app is a button too many.

**Owner answers (round 1)**

- Q1: (b). The profile half also touches `_layout.tsx`, which #17 and #21
  edit — sequence after them or rebase; say so in the issues.
- Q2: (c), and record it as an ADR so nobody re-adds the `@` in a redesign.
  Two consequences I want written down: slice 4's "lookup-by-handle beside
  lookup-by-email" and ADR-0016's tombstone-index note are moot, and the
  relay-address bridge stays slice 2's copyable email line. One rule I do
  want: `deleted` is reserved, so a living user can never dress as a
  tombstone. Mixed case and spaces are fine — "Nicklas W." is a name, not an
  identifier.
- Q3: (d). No toasts, no queue. The screen keeps what I typed and tells me
  why it didn't save; the switch shows what the server holds.
- Q4: (a). Dealt once at signing, from the address, stored on the row; the
  same on every friend's phone. A picker is a PATCH field away if anyone asks.
- Q5: (b), and one more ordering rule: the zone check runs *before* the sweep
  trigger on launch and foreground, so a day is never judged in a zone the
  phone has already left.
- Q6: (b).
- Q7: (b) + (i). State the scope in the ADR in one sentence so slice 9 cannot
  read it two ways.
- Q8: (b). If the user is unverified, the same modal is the honest answer to
  a mistyped sign-up address only if they can read that inbox — see round 3.
- Q9: (a).
- Q10: Agreed.

### Round 2 — mechanics unlocked by round 1

❓ **Q11** - **The display-name rule** (from Q2): one pure helper,
`normalizeUsername(raw)` in `server/lib/username.ts`: trim, collapse internal
whitespace runs to one space, reject control characters, 3–50 characters
after normalization (code points), reserved `deleted` (case-insensitive)
refused. Applied in `PATCH /users/me` **and** in the `user.create.before`
hook — so raw API sign-ups and slice 2's provisional names are held to the
same rule (the hook throws `APIError('BAD_REQUEST')`). Client: register and
settings stop lowercasing; the settings hint becomes "3–50 characters. This
is how witnesses see you."; the profile card drops the `@`.

➡️ Yes — the server is the validator, the client a courtesy.

---

❓ **Q12** - **`PATCH /users/me` shape** (from Q3, Q7): body
`{ username?, timezone?, notificationTime?, remindersEnabled? }`;
`remindersEnabled` must be a boolean; unknown keys stay ignored (as today);
`tintIndex` and `email` are never accepted; empty patch 400; response is
`profile()`, which gains `remindersEnabled: u.remindersEnabled ?? true`.

➡️ Yes. No limiter on PATCH — a person editing their own row.

---

❓ **Q13** - **Store and layout changes** (from Q3, Q5, Q6, Q7):
`updateProfile(patch)` becomes async — `await updateMe(token, patch)` then
`adoptIdentity(profile)`; throws `ApiError`. `refreshMe()` — `fetchMe` →
`adoptIdentity`, never throws, in-flight guard — replaces `_layout`'s raw
`fetchMe` call. `syncTimezone()` — `detectTimezone()` vs `me.timezone`, PATCH
when different, failure swallowed (`__DEV__` warn), nothing adopted until the
server answers. `remindersEnabled` and `setRemindersEnabled` leave the store;
`me.remindersEnabled` is the value; `ProfileUpdate` loses `email`. Launch
effect: `refreshMe` → `syncTimezone` → #17's graph refreshes → #21's
`runSweep` → `syncDailyReminder(me.remindersEnabled, me.notificationTime)`;
the foreground listener runs the same sequence. The `freshState` placeholder
gains `remindersEnabled: true` (and #23's `emailVerified: false`).

➡️ Yes. No persist-version bump: everything new is re-adopted from the server
at every launch; a missing boolean reads falsy for one launch at most, which
here means the local reminder is cancelled and rescheduled a second later.

---

❓ **Q14** - **Tint mechanics** (from Q4): `server/lib/tint.ts` exports
`TINT_COUNT = 5` (documented as the size of the client's `ticketTints`
palette, not imported across the boundary) and `tintFor(email)` = FNV-1a
32-bit over the lowercase address, modulo `TINT_COUNT`. `server/auth.ts`
gains `databaseHooks.user.create.before` returning
`{ data: { ...user, name: normalizeUsername(user.name), tintIndex:
tintFor(user.email) } }`. Tombstones keep resetting to 0 (ADR-0016).
`seedUser` bypasses hooks, so the existing `tintIndex: 0` assertions stand;
the hook is exercised through `auth.test.ts`.

➡️ Yes. If the palette ever grows, old rows keep their tint; the client
already renders `tintIndex % ticketTints.length`, so any integer is safe.

---

❓ **Q15** - **Settings layout and copy** (from Q8–Q10): sections in order —
**Name** (the field, blur/submit-save with a pending state and inline error;
the typed value survives a failure), **Account** (email row with "Verified"
or "Not verified · Verify" opening #23's modal; "Change email" → the
`change-email` route; "Change password" → the sheet, password sessions only),
**Daily reminder** (toggle and the eleven preset chips as today, disabled
while a save is in flight; the timezone sentence unchanged), **Danger zone**
(Sign out; #25's Delete my account). The footer "pacts live on this device
until the server learns them" — false since slice 5 — becomes "your settings
live on the server". Profile card: `{username}` without `@`;
"`{timezone}` · reminders `{notificationTime}`" reads "reminders off" when
disabled; the Settings row subtitle becomes "Name, account, reminders, sign
out".

➡️ Yes.

---

❓ **Q16** - **Change-email mechanics** (from Q8): server — `emailOTP({ …,
changeEmail: { enabled: true, verifyCurrentEmail: true } })` (the `change-
email` mail subject already exists in #23's mailer). Client — reuse #23's
`requestVerificationCode(token)` for the current-inbox code; add
`requestEmailChange(token, { newEmail, otp })` → `POST
/auth/email-otp/request-email-change` and `changeEmailWithCode(token,
{ newEmail, otp })` → `POST /auth/email-otp/change-email`; on success
`refreshMe()` and update the auth store's `email` mirror. Errors render the
server message (wrong/expired/exhausted code; "Email already in use"; "Email
is the same"). Other sessions are not revoked — the change already required
the current inbox.

➡️ Yes.

---

❓ **Q17** - **Change-password mechanics** (from Q9): `changePasswordApi(token,
{ currentPassword, newPassword })` → `POST /auth/change-password
{ currentPassword, newPassword, revokeOtherSessions: true }`; the response's
`token` replaces the stored bearer token (`useAuth.setState({ token })`); an
8-character check client-side mirrors register/reset; server errors (wrong
current password, too short) render inline.

➡️ Yes. The old token answering 401 afterwards is the proof, in tests and on
the second device.

---

❓ **Q18** - **Tests**: `server/lib/username.test.ts` (trim, collapse,
control characters, bounds by code points, reserved name, case preserved);
`server/lib/tint.test.ts` (range, determinism, case-insensitivity of the
address); `users.test.ts` — the PATCH matrix (whitespace collapse, 2 and 51
characters, `Deleted`, `remindersEnabled` true/false/`"yes"`, `tintIndex` and
`email` in the body ignored, default `remindersEnabled: true` in the shape);
`auth.test.ts` (real handler, real tokens) — sign-up with a two-character
name is 400, sign-up normalizes the name and stores `tintFor(email)`; the
change-email flow (no `otp` → 400; wrong current code → 400; happy path ends
with `GET /users/me` showing the new address and `emailVerified: true` on the
*same* token; a taken new address answers success with no mail; the same
address is 400); change-password (new token works, old token 401, wrong
current password 400, seven characters 400). Client: the `friends`/`pacts`
normalizer fixtures gain the new `User` fields. Screens verified manually per
CLAUDE.md.

➡️ Yes.

**Owner answers (round 2)**

- Q11–Q17: yes to all. On Q16, the copy must never say "we sent a code" at
  step 2 as if it were certain — the route is silent by design when the
  address is taken, and I would rather the sentence be true.
- Q18: yes; `auth.test.ts` is where every flow that crosses Better Auth's
  handler lives — extend it, don't start a second file.

### Round 3 — residuals, docs, split

❓ **Q19** - **The auth store's `email` mirror**: persisted, never read; an
email change would leave it stale. Drop it, or update it?

➡️ Update it in the change-email flow (one `setState`); dropping a persisted
key is safe but touches a file #23–#25 and slice 2 all edit — not worth the
churn now.

---

❓ **Q20** - **Unverified accounts and change-email**: `verifyCurrentEmail` is
global and binding (ADR-0014), so an account that cannot read its current
inbox cannot re-home — including a user who mistyped their address at
sign-up. Per-user bypass for unverified accounts?

➡️ No. An unverified account holds nothing (ADR-0015: no friends, hence no
pacts), so the fix is a fresh account at the right address; the wrong one
stays reclaimable by its real owner through the reset flow. The Account
section says so in one sentence when the address is unverified.

---

❓ **Q21** - **Rate limits**: Better Auth's built-in rules already cover
`/email-otp/request-email-change`, `/email-otp/change-email` (3 per 60s) and
`/change-password` (3 per 10s) in production; PATCH is a self-edit.

➡️ Nothing to add.

---

❓ **Q22** - **Slice 9 statement** (the brief asks for it crisply):

➡️ `remindersEnabled` is an account-level fact meaning exactly "send me the
daily reminder at `notificationTime` in `timezone`". It never silences
accountability events (miss, settlement, goal completion, friend request,
proposal). Delivery capability is per device and not this flag. Until push
lands, every signed-in device schedules its own local reminder from the
account flag. Anonymization sets it false; the sender skips tombstones
regardless.

---

❓ **Q23** - **Migration, persistence, backfill**: one migration
(`reminders_enabled boolean default true` on `user`, generated by
`auth:schema` + `db:generate`; numbered at implementation time after #15's
`0003` and #23's); no persist bump; existing accounts keep tint 0 and revert
to reminders-on (a device-local "off" cannot be migrated without a write —
the two accounts are the owner's).

➡️ Yes.

---

❓ **Q24** - **Docs**: README ("Settings", "Auth flow" and "Backend status"
bullets: display names, server-held preferences, change email/password);
`docs/backend-setup.md` "How auth works" (PATCH fields, the creation hook,
`changeEmail`, change-password); one CLAUDE.md sentence in Architecture notes
(profile preferences are server-held; the device owns the timezone and
PATCHes it on launch and foreground, adopted only once confirmed).

➡️ Yes.

---

❓ **Q25** - **Sub-issue split**: (A) server — `remindersEnabled` field and
migration, `normalizeUsername`, `tintFor`, the creation hook, PATCH rules,
`profile()`, tests; independent of slice 1. (B) client — store and layout
rework, Settings/Profile/Register copy, no `@`, no lowercasing; depends on A;
lands after #17, #21 and #25 (shared files) or rebases. (C) Account section —
`changeEmail` config, the `change-email` route, the password sheet, the
verified state, `auth.test.ts` additions; depends on #23 and B.

➡️ Three, as listed.

---

❓ **Q26** - **ADRs and glossary**: three drafts —
ADR-0025, ADR-0026,
ADR-0027. CONTEXT.md gains Username,
Tint, Timezone and Daily reminder under Account, and Provisional username
loses the word "handle". ADR-0012's "device-owned, PATCHed on every launch"
is extended, not contradicted (launch *and* foreground, confirmed before
adopted).

➡️ Yes.

**Owner answers (round 3)**

- Q19–Q26: agreed as recommended. On Q20: honest, and cheap — a sentence,
  not a flow.

Frontier empty after round 3.

## Decisions

1. The slice splits: the profile half ships independently of slice 1; the
   account half (change email, change password, verified state) follows #23
   and lands after #25.
2. **A username is a display name, not a handle**: 3–50 characters after
   trimming and whitespace-collapse, any case or script, control characters
   refused, not unique; two friends may share one. The `@` prefix is removed
   everywhere; the client stops lowercasing.
3. `deleted` (case-insensitive) is a reserved name — a living user can never
   render like a tombstone.
4. One pure helper, `normalizeUsername` in `server/lib/username.ts`, validates
   at `PATCH /users/me` and in the `user.create.before` hook (raw sign-ups and
   slice 2's provisional names alike; the hook aborts with `APIError`).
5. No unique index, no lookup-by-name, no first-sign-in picker; the `username`
   plugin is not adopted. Slice 4's lookup-by-handle and ADR-0016's
   tombstone-index note are moot; the relay-address bridge stays slice 2's
   copyable email line.
6. **Profile writes are server-confirmed**: `updateProfile(patch)` awaits the
   PATCH, adopts the returned profile, and throws to the screen; no optimistic
   profile write; inline errors keep what was typed; controls show the
   server's value and disable while a save is in flight.
7. Multi-device: last write wins per field; the other device catches up on
   its next profile refetch.
8. `refreshMe()` — a never-throwing, in-flight-guarded refresher — joins the
   ADR-0011 cadence: launch, foreground, and after mutations (the PATCH
   response). No polling.
9. **Timezone stays in PATCH** (it is the only channel; the server is the
   judge). The sync becomes server-confirmed and runs on launch **and
   foreground**: after `refreshMe`, a device zone differing from the stored
   one is PATCHed and adopted only from the response; a failed PATCH leaves
   the server's zone in place and retries next foreground. The client never
   overwrites its copy pre-confirmation. No manual picker.
10. The timezone check precedes the sweep trigger (#21's `runSweep`) on launch
    and foreground.
11. **`tintIndex` is server-owned**, dealt once in
    `databaseHooks.user.create.before` as `tintFor(email)` — FNV-1a over the
    lowercase address modulo `TINT_COUNT = 5` — for every sign-in method;
    never PATCHable; tombstones reset to 0 (ADR-0016). No backfill.
12. **`remindersEnabled` moves to the account**: a Better Auth additional
    field on `user` (`boolean`, default `true`, `input: false`), PATCHable
    through `/users/me`, carried by `profile()`/`ApiProfile`/`User`; the
    persisted store slice and `setRemindersEnabled` are removed.
13. **Scope of `remindersEnabled`: the daily reminder only** — the nudge at
    `notificationTime` in `timezone`. It never silences accountability events;
    any opt-out for those is slice 9's, under its own name. Delivery
    capability (permission, token) is per device and not this flag.
14. Every signed-in device schedules its local reminder from the account flag
    after each successful profile adopt; anonymization (#25) sets the flag
    false, and any sender skips tombstones anyway.
15. `PATCH /users/me` accepts `{ username?, timezone?, notificationTime?,
    remindersEnabled? }`; `remindersEnabled` must be boolean; unknown keys
    ignored; `tintIndex`/`email` never accepted; empty patch 400; no limiter.
16. **Email change** is the slice-1 mechanism, surfaced as a `change-email`
    modal route in the signed-in stack: step 1 proves the current inbox
    (`requestVerificationCode`, then `request-email-change { newEmail, otp }`),
    step 2 proves the new one (`change-email { newEmail, otp }`); then
    `refreshMe` and the auth store's `email` mirror. Server:
    `emailOTP({ …, changeEmail: { enabled: true, verifyCurrentEmail: true } })`.
17. Change-email copy is honest about the silent-when-taken request: "Nothing
    arriving? That address may already belong to an account." Step 2 offers
    "Start over" (the current-inbox code is single-use), not "Resend".
18. Other sessions are not revoked by an email change.
19. No unverified bypass of `verifyCurrentEmail`: a mistyped sign-up address is
    fixed by registering afresh (an unverified account holds nothing); the
    Account section says so when the address is unverified.
20. **Change password**: a sheet in the Account section (current + new, 8
    characters, no confirm field), `POST /auth/change-password` with
    `revokeOtherSessions: true`; the returned `token` replaces the stored
    bearer token; other devices sign out through the #23 seam. Shown for
    password sessions only (`useAuth.provider === 'password'`).
21. Deletion and sign-out stay in the Danger zone as #25 ships them; no
    "sign out everywhere".
22. Settings layout: Name, Account (email + verified state + change email +
    change password), Daily reminder, Danger zone; the stale footer copy is
    replaced; the profile card drops the `@` and says "reminders off" when
    disabled.
23. Rate limiting: nothing added — Better Auth's built-in rules cover the
    change-email and change-password routes.
24. The auth store's unread `email` mirror is updated on email change, not
    removed.
25. Migration: `user.reminders_enabled` via `auth:schema` + `db:generate`,
    numbered at implementation time; no persist-version bump; no backfill.
26. Tests: `server/lib/username.test.ts`, `server/lib/tint.test.ts`, the
    PATCH matrix in `users.test.ts`, sign-up/change-email/change-password
    cases in `auth.test.ts`; client fixtures updated; screens manual.
27. Docs: README, `docs/backend-setup.md`, one CLAUDE.md sentence.
28. Three sub-issues: A server (independent), B client (after A; after #17,
    #21, #25 or rebased), C account section (after #23 and B).
29. Three ADRs; CONTEXT.md gains Username, Tint, Timezone, Daily reminder and
    amends Provisional username. ADR-0012 is extended (launch *and*
    foreground, confirmed before adopted), not contradicted.

## Proposed ADRs

Drafted as `docs/adr/draft-3-<slug>.md`, in this order; integrated as ADR-0025, ADR-0026 and ADR-0027 (see `## Integrated`).

### ADR-0025 — `docs/adr/0025-username-is-a-display-name.md` (was `draft-3-username-is-a-display-name`)

```markdown
# ADR 0025: A username is a display name, not a handle — no uniqueness, no lookup by name, no `@`

Date: 2026-09-14
Status: accepted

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
```

### ADR-0026 — `docs/adr/0026-server-confirmed-profile.md` (was `draft-3-server-confirmed-profile`)

```markdown
# ADR 0026: Profile writes are server-confirmed, the device owns only the timezone, and server-owned fields are dealt at creation

Date: 2026-09-14
Status: accepted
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
```

### ADR-0027 — `docs/adr/0027-reminder-preference-on-the-account.md` (was `draft-3-reminder-preference-on-the-account`)

```markdown
# ADR 0027: The reminder opt-out lives on the account and governs only the daily reminder

Date: 2026-09-14
Status: accepted

## Context

`remindersEnabled` is a device-local zustand slice (default on) that decides
whether `src/lib/reminders.ts` schedules the one daily local notification at
the user's `notificationTime`. The server stores *when* to remind
(`notificationTime`, `timezone`) but not *whether*, so the push sender slice
9 will build — and any second device — cannot see an opt-out. Slice 7 settled
that per-user local-time reminders are not schedulable on Vercel Hobby and
left slice 9 to choose between keeping the local notification and a Pro cron;
either way the sender needs the flag. Slice 9's prompt also asks whether "off"
should silence breach and friend pushes too — a product question this slice
must answer before the flag exists.

## Decision

- `remindersEnabled` becomes a Better Auth additional field on `user`
  (`boolean`, default `true`, `input: false`), written through `PATCH
  /users/me`, carried by `profile()` and adopted into the client's `me` row
  like every other preference. The persisted store slice and
  `setRemindersEnabled` are removed; no persist-version bump.
- **Scope: the daily reminder only.** The flag means exactly "send me the
  daily reminder at `notificationTime` in `timezone`". It never silences
  accountability events — a miss, a settlement, a goal completion, a friend
  request, a proposal — which are the contract speaking, not reminders; the
  operating system's notification permission is the blanket switch for
  anyone who wants silence. If slice 9 wants an opt-out for accountability
  pushes it gets its own field with its own name.
- The flag is intent, per account. Delivery capability — permission granted,
  a push token — is per device and not this flag's concern.
- Until push lands, every signed-in device schedules its local reminder from
  the account flag after each successful profile adopt. Account deletion's
  anonymization sets the flag false; any sender skips tombstones regardless.

## Considered options

- **A per-device flag beside the push token.** Rejected: the daily reminder
  is one nudge per person; a device toggle would let two phones disagree
  about one intent.
- **One flag for every push.** Rejected: it lets a user keep a witness while
  never hearing from the contract — the product's premise inverted.
- **Two toggles now.** Rejected: a switch for pushes that do not exist yet.

## Consequences

- Slice 9 sends the daily reminder to users with `remindersEnabled` and a
  live token, and never consults the flag for event pushes; double delivery
  during the local-to-remote transition is slice 9's to settle.
- Existing accounts revert to reminders-on (a device-local "off" cannot be
  migrated without a write; the two accounts are the owner's).
```

## CONTEXT.md additions

Add to the `## Account` section (after **Session** and the slice-2 entries):

```markdown
**Username**:
The name a user is shown by — on their profile, on pacts they create or keep,
in notices. A display name, not a handle: 3–50 characters, any case or
script, not unique — two friends may share one, and the pact, the avatar tint
and the email on the friend row tell them apart. Chosen at sign-up (or derived
for a social sign-up — see Provisional username), editable in Settings;
`deleted` is reserved for Deleted accounts. _Avoid_: "handle", "@name";
"display name" as a separate field — it is the one `username`.

**Tint**:
The pastel a user's avatar is printed in — one of the five ticket tints. Dealt
once at sign-up by the server from a hash of the address and stored on the
row, so it is the same on every friend's device; not chosen, not changed. A
pact's tint is a different thing: it rotates with the shelf at creation.
_Avoid_: "theme", "avatar colour" as something a user picks.

**Timezone**:
The IANA zone the server judges a user's days in (ADR-0012). The device owns
it — there is no picker — and the server holds it: the app sends the device's
zone at sign-up and, on launch and foreground, whenever it differs from the
stored one, adopting it only once the server confirms. _Avoid_: "local time"
for the stored value; "time zone setting" (nothing is set by hand).

**Daily reminder**:
The one nudge a user opts into — at their `notificationTime`, in their
Timezone — held on the account as `remindersEnabled` so every device and,
later, the push sender agree. Off silences only this nudge: notices about
misses, settlements, requests and proposals are the contract speaking, not
reminders. _Avoid_: "notifications" for the toggle; "reminder" for an
accountability notice.
```

Amend **Provisional username** (slice 2's entry) so it stops saying "handle":

```markdown
**Provisional username**:
The Username the server derives for a social sign-up (from the provider's
given name, else the email local-part, else `signer-xxxx`) so the account is
valid before the user picks their own name in Settings. It passes the same
display-name rule as a typed one. _Avoid_: "display name" as something
different — it is the same `username` field, merely unchosen.
```

## PRD draft

**Title:** PRD: profile & settings — display names, server-confirmed saves,
server-dealt tint, the account-level reminder flag, change email and password
(slice 3)

**Body:**

PRD from the 2026-09-14 grilling session on slice 3 (see
`docs/grill-outcomes/3-profile-settings.md` for the full record). Durable
decisions are recorded in ADR-0025 (a username is
a display name, not a handle), ADR-0026 (profile
writes are server-confirmed; the device owns only the timezone; server-owned
fields are dealt at creation — extends ADR-0012) and
ADR-0027 (the reminder opt-out lives on
the account and governs only the daily reminder); vocabulary in `CONTEXT.md`
(Username, Tint, Timezone, Daily reminder). The email-change mechanism is
ADR-0014's (`emailOTP` `changeEmail` with `verifyCurrentEmail`); the verified
state and the delete sheet are slice 1's (#23, #25).

### Problem Statement

The profile slice is real but lies in four places. Every save is
fire-and-forget: a failed PATCH is silently reverted by the next launch, so
what Settings shows and what the server holds can differ for days. The
timezone runs backwards — the device overwrites its own copy before the
server has confirmed anything, then forgets the PATCH — and since slices 6 and
7 that stored zone is the clock of record for open and closed days and the
Sweep's verdict for users who never open the app. The avatar tint every friend
sees is a column nothing can set, so every real user is butter. The reminder
toggle is a device secret: the server knows when to remind but not whether,
so a second device and the coming push sender cannot honour an opt-out. The
username is styled as a handle (`@name`, forced lowercase) without being one,
inviting a uniqueness nobody enforces. And the address a person registered
with is immutable, and their password unchangeable, from inside the app.

### Solution

A username becomes what it already is — a display name: 3–50 characters,
any case, not unique, validated by one server helper at sign-up and on
PATCH, `deleted` reserved, the `@` gone. Profile writes stop lying:
`updateProfile` awaits the PATCH and adopts what the server returns, errors
show inline, nothing is optimistic, and the profile refetches with the graphs
on launch and foreground. The device still owns the timezone but the server
holds it: a differing zone is PATCHed on launch and foreground and adopted
only from the response, before the Sweep runs. `tintIndex` is dealt once by
a Better Auth creation hook from a hash of the address, for every sign-in
method. `remindersEnabled` moves onto the account as a Better Auth field
with one meaning — the daily nudge, never the accountability pushes.
Settings gains an Account section: the address with its verified state,
change email through the two-inbox code flow slice 1 fixed, change password
with other devices signed out. Deletion stays in the Danger zone.

### User Stories

1. As a user, I want the name my friends see to be my name — capitals,
   spaces and all — not a lowercase handle nobody looks up.
2. As a user, I want a failed save to tell me so and keep what I typed, so
   that Settings never shows me something the server does not hold.
3. As a user with two phones, I want a change on one to show on the other the
   next time I open it.
4. As a traveller, I want my days judged in the zone my phone is in, and I
   want the app to make sure the server knows before it closes a day on me.
5. As a friend, I want each person's avatar to have its own colour, the same
   on every device.
6. As a user who turned reminders off, I want that to hold on every device
   and for the future push sender — and I still want to hear when I miss.
7. As a user, I want to change my email from Settings by proving I own both
   the old inbox and the new one, without being signed out.
8. As a user, I want to change my password from Settings and have every other
   device signed out.
9. As a user with an unverified address, I want Settings to tell me why I
   cannot change it and what to do instead.
10. As a developer, I want the creation rules (name, tint) to hold for social
    sign-ups without a second code path.

### Implementation Decisions

**Schema / migration.** One migration, numbered at implementation time (after
slice 4's `0003` and #23's): `user.reminders_enabled boolean default true`,
declared as a Better Auth additional field `remindersEnabled: { type:
'boolean', required: false, defaultValue: true, input: false }` in
`server/auth.ts`, then `npm run auth:schema` and `npm run db:generate`.
Nothing else changes; no data backfill (existing rows keep tint 0 and
reminders on).

**Server — pure helpers.** `server/lib/username.ts` exports
`normalizeUsername(raw: unknown): { ok: true; name: string } | { ok: false;
error: string }`: string required; trim; collapse internal whitespace runs to
one space; refuse control characters (`\p{Cc}`); 3–50 code points after
normalization; refuse `deleted` case-insensitively. Error copy: "Names are
3–50 characters." / "That name is reserved." `server/lib/tint.ts` exports
`TINT_COUNT = 5` (documented as the size of the client's `ticketTints`
palette) and `tintFor(email: string): number` — FNV-1a 32-bit over the
lowercase, trimmed address, modulo `TINT_COUNT`.

**Server — creation hook (`server/auth.ts`).** `databaseHooks.user.create.
before(user)`: normalize `user.name` with `normalizeUsername` (throw
`new APIError('BAD_REQUEST', { message })` from `better-auth/api` on failure)
and return `{ data: { ...user, name, tintIndex: tintFor(user.email) } }`. It
runs for email sign-up and, later, `createOAuthUser` alike; it is the only
place `tintIndex` is ever written (tombstones reset it to 0 in #25).

**Server — `PATCH /users/me` (`server/routes/users.ts`).** Body
`{ username?, timezone?, notificationTime?, remindersEnabled? }`. `username`
goes through `normalizeUsername` (400 with its error); `timezone` and
`notificationTime` validate as today; `remindersEnabled` must be a boolean
(400 "remindersEnabled must be true or false."); unknown keys — including
`tintIndex` and `email` — are ignored; an empty patch is 400. Returns
`profile()`. No limiter. `profile()` in `routes/shared.ts` gains
`remindersEnabled: u.remindersEnabled ?? true` beside #23's `emailVerified`.

**Server — email change (`server/auth.ts`, after #23).** `emailOTP({ …,
changeEmail: { enabled: true, verifyCurrentEmail: true } })`. No other
change: the routes are Better Auth's (`POST /api/auth/email-otp/
request-email-change { newEmail, otp }` where `otp` is a code issued for the
*current* address by `send-verification-otp { email, type:
'email-verification' }`; `POST /api/auth/email-otp/change-email { newEmail,
otp }`), the `change-email` mail subject is #23's, core `user.changeEmail`
stays off. Behaviours to rely on: the current-inbox code is single-use; the
request answers `{ success: true }` without mailing when the new address is
taken; the final step answers 400 "Email already in use" or "Email is the
same"; the session token survives; other sessions are not revoked.

**Server — password change.** Nothing to add: `POST /api/auth/change-password
{ currentPassword, newPassword, revokeOtherSessions: true }` verifies the
current password, enforces the 8-character minimum (#23), deletes every
session of the user including the caller's, and returns `{ token }`.

**Client — API (`src/lib/api.ts`).** `ApiProfile` gains `remindersEnabled:
boolean` (beside #23's `emailVerified`); `updateMe`'s patch type widens to
`Partial<Pick<ApiProfile, 'username' | 'timezone' | 'notificationTime' |
'remindersEnabled'>>`. New: `requestEmailChange(token, { newEmail, otp })`,
`changeEmailWithCode(token, { newEmail, otp })`, `changePasswordApi(token,
{ currentPassword, newPassword })` → returns the new token. `toProfile`
maps `remindersEnabled ?? true`.

**Client — store (`src/store/use-store.ts`, `src/lib/friends.ts`,
`src/store/types.ts`).** `User` gains `remindersEnabled`; `profileToUser`
maps it; `freshState`'s placeholder carries `remindersEnabled: true`.
`ProfileUpdate` becomes `{ username?, timezone?, notificationTime?,
remindersEnabled? }`. `updateProfile(patch)` is `async`: `requireToken()`,
`await updateMe(...)`, `adoptIdentity(profile)`; throws `ApiError`. New
`refreshMe()`: the friends-idiom refresher (token check, in-flight guard,
`fetchMe` → `adoptIdentity`, never throws, `__DEV__` warn). New
`syncTimezone()`: if `detectTimezone() !== me.timezone`, `await
updateProfile({ timezone })` with the failure swallowed (`__DEV__` warn);
nothing is adopted until the server answers. `remindersEnabled`,
`setRemindersEnabled` and the `remindersEnabled` `partialize` key are
removed. No persist-version bump.

**Client — layout (`src/app/_layout.tsx`).** The launch effect becomes: `await
refreshMe()` (replacing the raw `fetchMe`/`adoptIdentity` with the device-zone
override — delete that override) → `await syncTimezone()` → #17's
`refreshFriends()`/`refreshPacts()` → #21's `runSweep()` →
`syncDailyReminder(me.remindersEnabled, me.notificationTime)`. The
`AppState` `active` listener runs the same sequence. The 401 seam (#23)
handles a dead token; no bespoke 401 branch.

**Client — Settings (`src/app/settings.tsx`).** Sections in order:
- **Name** — the text input, saved on blur/submit through `updateProfile`;
  a pending state while in flight; on failure an inline error and the typed
  value kept; no lowercasing; hint "3–50 characters. This is how witnesses
  see you."
- **Account** — the address with "Verified" or "Not verified · Verify" (the
  latter opens #23's `verify-email` modal, with the sentence "Changing your
  address starts with a code to this one. Can't receive it? Start a fresh
  account — an unverified account holds nothing yet."); "Change email" →
  `router.push('/change-email')`; "Change password" → the sheet below, shown
  only when `useAuth.provider === 'password'`.
- **Daily reminder** — toggle → `updateProfile({ remindersEnabled })`; chips →
  `updateProfile({ notificationTime })`; on success
  `syncDailyReminder(me.remindersEnabled, me.notificationTime)`; on failure
  an inline error and no change; controls disabled while a save is in flight;
  the timezone sentence stays.
- **Danger zone** — Sign out (as today) and #25's Delete my account sheet,
  untouched.
- Footer: "My Pact · your settings live on the server".

**Client — change-email route (`src/app/change-email.tsx`, signed-in stack,
modal presentation like `create`).** Step 1: "First, a code goes to
{current}." → **Send code** (`requestVerificationCode`) → a 6-digit input
(`textContentType="oneTimeCode"` / `autoComplete="one-time-code"`) and a new
email input → **Continue** (`requestEmailChange`). Step 2: "Now check {new}."
+ "Enter the code we sent there. Nothing arriving? That address may already
belong to an account." → code input → **Change email**
(`changeEmailWithCode`) → `refreshMe()` → `useAuth.setState({ email })` →
back. A **Start over** link returns to step 1 (the current-inbox code is
single-use). Server messages render inline. `<Paper>`, tokens, no hard-coded
colours.

**Client — change-password sheet (in `settings.tsx`).** Current password and
new password (8-character client check, same copy as register); **Change
password** → `changePasswordApi` → `useAuth.setState({ token })` → close with
a confirmation line "Other devices have been signed out." Errors inline.

**Client — copy sites.** `profile.tsx`: `{me.username}` without `@`;
"`{timezone}` · reminders `{notificationTime}`" reads "reminders off" when
disabled; the Settings row subtitle "Name, account, reminders, sign out".
`register.tsx`: no `.toLowerCase()` on the username; the 3-character
courtesy check stays. `avatar.tsx` unchanged (it already renders
`tintIndex % ticketTints.length`).

**Docs.** README: "Settings" bullet (name, account — change email/password,
delete — reminders held on the server, timezone follows the device),
"Auth flow" bullet (change email/password), "Backend status" (`PATCH
/users/me` fields). `docs/backend-setup.md` "How auth works": PATCH accepts
`username`, `timezone`, `notificationTime`, `remindersEnabled`; the creation
hook (name rule, tint); `changeEmail` with `verifyCurrentEmail`; change-password
rotates the token. CLAUDE.md, Architecture notes, one sentence: profile
preferences are server-held and re-adopted at launch/foreground; the device
owns the timezone and PATCHes it, adopting only what the server confirms.

### Testing Decisions

Route tests at the request seam over real local Postgres; pure helpers under
unit tests; flows that cross Better Auth's handler in `auth.test.ts` with real
tokens.

- **`server/lib/username.test.ts`**: trims and collapses ("  Nicklas   W. " →
  "Nicklas W."); preserves case and non-Latin scripts; refuses control
  characters; 2 and 51 code points refused, 3 and 50 accepted; `Deleted`
  refused; non-strings refused.
- **`server/lib/tint.test.ts`**: `tintFor` is in `[0, TINT_COUNT)`,
  deterministic, case- and whitespace-insensitive on the address, and not
  constant across a handful of addresses.
- **`users.test.ts`** (PATCH): whitespace collapse round-trips; `Deleted` →
  400; `remindersEnabled: false` persists and returns; `"yes"` → 400;
  `tintIndex: 3` and `email` in the body leave the row unchanged; the profile
  shape includes `remindersEnabled: true` by default (update the existing
  `GET /users/me` assertion).
- **`auth.test.ts`** (real handler): sign-up with `name: ' bo '` → 400 and no
  user row; sign-up with `name: 'Nicklas  Winger'` → `GET /users/me` shows
  `username: 'Nicklas Winger'` and `tintIndex === tintFor(email)`.
  Change email: `request-email-change` without `otp` → 400; with a wrong
  current-inbox code → 400; happy path — `send-verification-otp` for the
  current address yields an outbox code, `request-email-change { newEmail,
  otp }` yields a `change-email` outbox mail to the new address,
  `change-email { newEmail, otp }` succeeds, and `GET /users/me` on the
  *same* token shows the new address with `emailVerified: true`; a taken
  `newEmail` answers `{ success: true }` with no new outbox mail; the same
  address → 400. Change password: the returned token answers 200 on
  `GET /users/me`, the pre-change token 401, wrong current password 400,
  seven characters 400.
- **Client**: `src/lib/friends.test.ts` / `pacts.test.ts` fixtures gain
  `remindersEnabled` (and #23's `emailVerified`); `profileToUser` maps it.
- **Manual** (CLAUDE.md loop, two throwaway accounts): rename with capitals
  and see it on the friend's device; kill the API and change the reminder
  time — the chip does not move and the error shows; change the simulator's
  zone, foreground the app, and read the new zone from `GET /users/me`;
  two fresh accounts get different avatar tints on both devices; change
  email end to end reading codes from the API terminal, still signed in
  afterwards; change password and watch the second device sign out on its
  next request.

### Acceptance criteria

- `PATCH /users/me` enforces the display-name rule (trim, collapse, control
  characters, 3–50 code points, `deleted` reserved), validates
  `remindersEnabled` as a boolean, ignores `tintIndex`/`email`, and returns
  a profile carrying `remindersEnabled`; `users.test.ts` covers the matrix.
- Sign-up through the real handler stores a normalized name and
  `tintIndex === tintFor(email)`; a two-character name is refused with 400.
- Every profile save in Settings awaits the server: on failure the control
  keeps the server's value (the name field keeps the typed text) and shows
  the error inline; on success the returned profile is adopted and the local
  reminder re-synced. No fire-and-forget `updateMe` remains.
- On launch and on foreground the client refetches the profile, PATCHes a
  differing device zone *before* the sweep trigger, and adopts the zone only
  from the server's response; `_layout.tsx` no longer overrides the server's
  zone locally.
- `remindersEnabled` lives on the user row (migration applied with
  `npm run db:migrate`), is absent from the persisted client slice, and the
  toggle round-trips through PATCH; the profile card and Settings read it
  from `me`.
- The `@` prefix and client-side lowercasing are gone; mixed-case names
  render everywhere a username renders.
- Change email works end to end with two codes (current inbox, then new),
  keeps the session, updates the address for friends on their next refresh,
  and shows honest copy when the new address is taken; `auth.test.ts`
  covers it.
- Change password rotates the bearer token and signs other devices out on
  their next request; shown only for password sessions.
- Deletion and sign-out remain in the Danger zone as #25 ships them.
- No new limiter, no polling, no persist-version bump.
- Docs updated (README, `docs/backend-setup.md`, CLAUDE.md sentence);
  `npx tsc --noEmit`, `npx expo lint`, `npm test` green.

### Out of Scope

- A unique-handle index, lookup-by-name, invite links, the Better Auth
  `username` plugin, a first-sign-in username picker.
- An avatar-tint picker (one PATCH field away if wanted).
- An opt-out for accountability pushes (slice 9, under its own field name),
  push tokens, remote delivery, double-delivery handling.
- "Sign out everywhere"; a non-password confirmation for social-only
  accounts on password change or deletion (slice 2 — such users set a
  password through Forgot password first).
- An unverified bypass of `verifyCurrentEmail`; revoking other sessions on
  email change.
- Dropping the auth store's unread `email` mirror (updated, not removed).

### Suggested sub-issues

1. **Server: display-name rule, dealt tint, the account reminder flag,
   PATCH** — `server/lib/username.ts` + tests, `server/lib/tint.ts` + tests,
   the `user.create.before` hook, the `remindersEnabled` additional field and
   migration, `PATCH /users/me` validation and `profile()`; `users.test.ts`
   matrix; the sign-up cases in `auth.test.ts` (create the file if #23 has
   not yet). Independent of slice 1.
2. **Client: server-confirmed profile, timezone sync, reminders from the
   account, display-name copy** — `api.ts`/`types.ts`/`friends.ts` fields,
   `updateProfile` async, `refreshMe`, `syncTimezone`, the `_layout.tsx`
   sequence, Settings sections Name / Daily reminder / footer, Profile and
   Register copy, fixture updates, README + CLAUDE.md sentence. Depends on 1;
   lands after #17, #21 and #25 (shared files) or rebases over them.
3. **Client + config: the Account section** — `changeEmail` plugin config,
   the `change-email` modal route, the change-password sheet, the verified
   state row, `api.ts` calls, `auth.test.ts` change-email and change-password
   cases, backend-setup docs. Depends on #23 and on 2.

### Further Notes

- Use the CONTEXT.md vocabulary: Username, Tint, Timezone, Daily reminder,
  Verified account, Code, Session. "The device owns the timezone; the server
  holds it" is the rule the sync enforces.
- The creation hook is the only writer of `tintIndex` and the second
  enforcer of the name rule; slice 2's `mapProfileToUser` must yield a name
  that passes `normalizeUsername` (fall through to the next candidate when it
  does not) and must not attempt to set `tintIndex` (`input: false` blocks
  it).
- Better Auth's built-in limiter rules already cover the change-email and
  change-password routes in production; do not add a Hono limiter to PATCH.

## Outcome paragraph

**Outcome:** grilled to twenty-nine decisions; ADR-0025, ADR-0026
(extending ADR-0012) and ADR-0027 record the
durable ones, CONTEXT.md gains Username, Tint, Timezone and Daily reminder
(and Provisional username loses the word "handle"), and the PRD draft carries
the spec in three sub-issues. The handle question is answered against the
prompt: a username is a display name — 3–50 characters, any case, not
unique, validated by one server helper at sign-up and PATCH, the `@` gone,
`deleted` reserved for tombstones — so lookup-by-handle, a tombstone-aware
index and a first-sign-in picker never exist. Profile
writes stop lying: `updateProfile` awaits the PATCH and adopts what the
server returns, errors show inline, nothing is optimistic, and the profile
refetches with the graphs on launch and foreground. The device still owns the
timezone but the server holds it — a differing zone is PATCHed on launch and
foreground and adopted only from the response, before the Sweep runs.
`tintIndex` becomes a server-owned fact dealt once in a `user.create.before`
hook from a hash of the address, for every sign-in method. `remindersEnabled`
moves onto the account as a Better Auth field with one meaning: the daily
nudge, never the accountability pushes. Email change is slice 1's two-inbox
code flow, session kept; password change rotates the token and signs other
devices out; deletion stays in the Danger zone. Feeds slice 9:
the reminder flag's scope. Feeds slice 2: provisional names pass the same
rule; tint comes from the hook, not `mapProfileToUser`.

## Hand-offs

**Slice 9 — reminders & push (inherits the most; stated crisply):**

- **`remindersEnabled` is an account-level fact with exactly one meaning:
  "send me the daily reminder at `notificationTime` in `timezone`."** It is
  on the user row (Better Auth additional field, default true), PATCHed
  through `/users/me`, carried by `profile()`.
- **Scope: the daily reminder only.** It never silences accountability
  events — miss, settlement, goal completion, friend request, proposal.
  Those are the contract speaking; the OS permission is the blanket switch.
  If you want an opt-out for event pushes, add a *new* field with its own
  name (e.g. `eventPushEnabled`) — do not widen this one.
- **Intent, not capability.** Permission-denied devices and dead tokens are
  per-device facts for your token table; the flag says nothing about them.
- **Until push lands, the local notification remains the reminder**: every
  signed-in device schedules it from the account flag after each successful
  profile adopt (`_layout.tsx` launch/foreground sequence, Settings saves).
  Double delivery during the local-to-remote transition is yours to settle;
  the flag is the same on both sides.
- Anonymization sets the flag false; skip `deleted_at IS NOT NULL` rows
  anyway.
- The sender reads `notificationTime` + `timezone` + `remindersEnabled` from
  the user row; slice 7's constraint stands — per-user local-time reminders
  are not schedulable on Hobby.

**Slice 2 — social sign-in (deferred, settled):**

- The `user.create.before` hook runs for `createOAuthUser` too: it normalizes
  `name` with `normalizeUsername` (abort with 400 on failure) and deals
  `tintIndex` from `tintFor(email)`. `mapProfileToUser` must produce a name
  that passes the rule — given name → email local-part → `signer-xxxx`,
  falling through when a candidate is shorter than three characters — and
  must not set `tintIndex` (`input: false` blocks it; the hook owns it).
- A provisional username may keep the provider's capitalisation — it is a
  display name.
- "Change password" is shown only for `useAuth.provider === 'password'`;
  social-only users set a password through Forgot password first (Better
  Auth creates a credential account). Extend the gate when a user can hold
  both.
- Social-created users are verified from creation, so the change-email flow
  (both inboxes) works for them unchanged; Apple relay addresses receive the
  current-inbox code only if the sender domain is registered with Apple
  (your existing hand-off to slice 1).

**Slice 8 — notifications:** copy names people by display name, never with
an `@`; two friends may share a name — disambiguate by the pact, not by the
name. A deleted counterpart renders as `deleted` (ADR-0016); no living user
can carry that name.

**Slice 4 — friends:** lookup-by-handle is struck (no handles exist); the
neutral `duplicate` copy and the email lookup are unchanged. Counterpart
profiles in `GET /friends` and the pacts sidecar now carry `remindersEnabled`
and `emailVerified` like any profile — nothing reads them for counterparts.

**Slice 1 implementers (#23, #25):** the Settings screen gains Name / Account /
Daily reminder / Danger zone sections in this slice; #25's delete sheet stays
in the Danger zone untouched. #25's anonymization statement should also set
`reminders_enabled = false` if the column exists by then (sub-issue 1 adds
it); otherwise sub-issue 1 adds that column to the statement. `auth.test.ts`
is the one file for every flow through Better Auth's handler — this slice
extends it.

**Slice 7 — cron:** nothing changes in the Sweep; the stored zone it reads is
now PATCHed on launch *and* foreground and adopted only once confirmed, and
the device's zone check precedes its sweep trigger.

**Everyone:**

- `normalizeUsername` (`server/lib/username.ts`) is the only name rule;
  `tintFor` (`server/lib/tint.ts`) the only tint writer; `TINT_COUNT` mirrors
  the client's five-tint `ticketTints` palette — change both or neither.
- `updateProfile` throws; `refreshMe` and `syncTimezone` never do. New
  profile fields are re-adopted at launch — no persist bumps for them.

## Integrated

Integrated 2026-09-14.

- ADRs: ADR-0025 (`docs/adr/0025-username-is-a-display-name.md`), ADR-0026
  (`docs/adr/0026-server-confirmed-profile.md`), ADR-0027
  (`docs/adr/0027-reminder-preference-on-the-account.md`). ADR-0012 gained a
  one-line "Extended by ADR-0026" note; ADR-0014/0015/0016 are relied on, not
  amended (ADR-0016's tombstone-index note is moot by ADR-0025, left as
  written).
- CONTEXT.md: `## Account` — **Username**, **Tint**, **Timezone**, **Daily
  reminder** added after **Relay address**; **Provisional username** amended
  ("The Username the server derives…", "passes the same display-name rule").
  Every other entry unchanged.
- GitHub issues (all `ready-for-agent`): PRD #39; sub-issues #40 (server:
  `normalizeUsername`, `tintFor` + the creation hook, `remindersEnabled`
  field + migration, PATCH validation, tests — blocked by none; coordinates
  with #23/#25 on shared files), #41 (client: server-confirmed
  `updateProfile`, `refreshMe`/`syncTimezone` before the sweep, reminders
  from the account, display-name copy, README/CLAUDE.md — blocked by #40 and
  by #17/#21/#25 on shared files), #42 (client + config: the Account section,
  `change-email` route, password sheet, `changeEmail` config, `auth.test.ts`
  cases, backend-setup docs — blocked by #23, #41, #25). Sequential:
  #40 → #41 → #42. README, CLAUDE.md, `server/auth.ts` and the code are
  untouched by this integration — those issues change them.
- `docs/grill-prompts.md` slice 3 marked ✅ COMPLETED 2026-09-14.

### ADR slug → number map (for the slice 9 grill / integrator)

| Draft slug (as referenced by the slice 9 grill) | ADR |
| --- | --- |
| `draft-3-username-is-a-display-name` | ADR-0025 — `docs/adr/0025-username-is-a-display-name.md` |
| `draft-3-server-confirmed-profile` | ADR-0026 — `docs/adr/0026-server-confirmed-profile.md` |
| `draft-3-reminder-preference-on-the-account` | ADR-0027 — `docs/adr/0027-reminder-preference-on-the-account.md` |

Next free ADR number after this integration: 0028 (slice 9's `draft-9-*`
files, grilled concurrently, are not yet numbered).
