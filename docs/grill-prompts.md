# Grilling prompts — mock → real feature slices

One self-contained prompt per slice from the 2026-07-02 completeness audit,
ordered as audited. Copy a single block into a fresh session to start a
`/grilling` interview on that slice. Each prompt tells the grill which files
and docs to ground itself in first, states where things stand, sketches a
deliberately loose plan, and lists the tensions to probe hardest.

Usage notes:

- **All ten slices are grilled and grilling is closed** (ADR-0031,
  2026-09-16). Slice 10 first (2026-07-02), slice 5 on 2026-07-03, slices
  1–4 and 6–9 on 2026-09-14. Outcomes live in `docs/grill-outcomes/`; the
  durable decisions are ADR-0009..0030 and the specs are PRDs #14–#43 with
  their sub-issues. Nothing below is pending — the per-slice "✅ COMPLETED"
  paragraphs are the record; the prompts are history. Do not start a new
  grill session from this file, and do not re-grill a deferred slice when
  its trigger fires — re-ground its PRD against the code and build it.
- **Build order** (ADR-0031): slice 6 (#18) → slice 7 (#32) → slice 8
  (#35), plus #17 as their discovery-cadence prerequisite. These three turn
  the half-local app into the working social loop and are the only issues
  that carry `ready-for-agent` (with #27, the stub removal).
- **Deferred** (ADR-0031): slices 1, 2, 3, the slice-4 remainder (#15/#16)
  and 9. Their ADRs stay accepted; their issues carry `deferred`, and each
  slice's "Build status" line below names the trigger that re-opens it.
- Historical: slices 5 → 6 → 7 → 8 → 9 formed a dependency chain (pacts →
  check-ins → cron → notifications → push) and were grilled in that order
  so earlier answers fed later sessions; the outcomes cite each other
  accordingly. Slice 10 (demo mode) was grilled first, as recommended. The
  then-pending prompts (1–4, 6–9) were re-grounded 2026-07-09 against the
  post-slice-5, API-only code before their 2026-09-14 sessions.

---

## 1. Email+password auth — hardening the one real slice — ✅ COMPLETED 2026-09-14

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
tombstone-aware handles. Feeds slice 7: the abandoned-session sweep. The prompt below is kept as the historical record of what was probed — do not copy it into a new session.

**Build status (ADR-0031, 2026-09-16): deferred.** #22–#25 carry
`deferred`. Trigger: before the first beta with anyone outside the owner's
circle, or the first real password-reset request — whichever comes first.
The mailer, the limiter and the verification gate all wait with it.

```text
Grill me on my plan to harden email+password auth — the only fully real
slice today — before the domain endpoints pile more weight on it.

Ground yourself in these first:
- src/store/use-auth.ts (session store, signOut wipe)
- src/lib/api.ts (bearer flow, set-auth-token header)
- src/app/_layout.tsx:70-91 (launch-time fetchMe; only 401 signs out)
- server/auth.ts and docs/backend-setup.md ("How auth works")
- docs/adr/0001-backend-stack.md

Where things stand: registration/login/sign-out run for real against Better
Auth (bearer plugin), token in expo-secure-store (AsyncStorage/localStorage
on web). Launch validates the session via fetchMe — 401 signs out, network
failure keeps the session so offline start works. Missing entirely:
password reset, email verification (the emailVerified column exists,
unused), email change, account deletion, rate limiting. There is no email
transport anywhere in the repo.

My loose plan: pick an email provider, enable Better Auth's
forgetPassword + email verification, add a forgot-password screen, add
basic rate limiting, and revisit session expiry defaults.

Grill me hardest on:
- Unverified emails + friend-lookup-by-email: today anyone can register
  someone else's address and receive friend requests meant for them. Does
  verification need to gate the friends graph, not just exist?
- Session lifetime: infinite bearer sessions vs expiry/refresh — what does
  Better Auth default to, and what should a habit app do?
- Web token storage: localStorage-backed today (XSS surface) — acceptable,
  or should web use cookies while native keeps bearer?
- Account deletion: cascades exist in the schema but no endpoint or UI.
  What does deletion do to friendships and (future) pacts the user keeps?
- Password reset UX on native (deep link back into the app?).
```

---

## 2. Google / Apple sign-in — from 501 stub to working OAuth — ✅ COMPLETED 2026-09-14

**Outcome:** grilled to nineteen decisions and deferred on purpose: the
slice waits for slice 1 (verification, password reset, deletion — PRD #22)
and the 6–8 chain, and is picked up before the first beta with strangers —
but every design is settled now, and the lying stub is deleted immediately.
ADR-0018/0019/0020 record the durable ones (social sign-in keeps bearer
sessions — native Apple ID tokens, browser Google, no web flow yet;
implicit linking only between verified identities; the Apple
authorization code is exchanged at sign-in so deletion can revoke the
grant), CONTEXT.md gained Sign-in method, Provisional username and Relay
address under Account, and PRD #26 (`ready-for-human` — blocked on slice 1
plus owner console provisioning; sub-issues #27 remove the stub
`ready-for-agent` now, #28 server providers + `/social/apple`, #29 Apple
on iOS, #30 Google on iOS + Android, #31 owner console provisioning
`ready-for-human`) carries the spec. Mechanism: Apple signs in natively on
iOS with an identity token (Expo-Go-testable, no secret at sign-in, works
against a LAN-IP API); Google signs in through the system browser on iOS
and Android via Better Auth's redirect flow driven by the vendor Expo
client, whose cookie is read once and discarded — sessions stay bearer
tokens everywhere (ADR-0001/0017) and the Better Auth client never touches
domain calls. Web ships nothing; its settled future is ID tokens, not
cookies. Linking keeps Better Auth's verified-both-sides default: an
unverified password row blocks social sign-in with honest copy instead of
being taken over — which is exactly why verification must land first. No
secret rotates: the server holds the `.p8` and mints five-minute Apple
secrets on demand, exchanging the native authorization code at sign-in so
slice 1's deletion can revoke the grant. Usernames are server-derived
provisional handles; the timezone is PATCHed before `signedIn` flips;
relay-address users get a copyable email line. Guideline 4.8 binds Google
to Apple on iOS, so Apple ships first. Feeds slice 1: verification gating,
reset for social-only users, Apple revoke in `beforeDelete`, relay-domain
registration for outbound mail. Feeds slice 3: the provisional username.
Feeds slice 4: invite-by-username as the relay answer. The prompt below is
kept as the historical record of what was probed — do not copy it into a
new session.

**Build status (ADR-0031, 2026-09-16): deferred** — as the grill itself
decided. #26 and #28–#31 carry `deferred`; #27 (delete the stub) stays
`ready-for-agent` because it removes a lie and adds no mechanism. Trigger:
after slice 1, before store submission.

```text
Grill me on my plan to turn the Google/Apple sign-in buttons from stubs
into a working flow.

Ground yourself in these first:
- docs/backend-setup.md ("Google / Apple login" checklist + "Client-side
  wiring" section)
- server/auth.ts:29-49 (providers activate only when env creds exist)
- src/store/use-auth.ts:81-88 (signInSocial throws 501 — no client flow
  exists)
- src/components/auth-bits.tsx (SocialButtons)
- src/lib/api.ts (expo-origin header / app scheme handling)

Where things stand: the UI is fully scaffolded and the server activates
each provider from env credentials, but the client never calls
/api/auth/sign-in/social and no OAuth redirect flow exists. Native needs
expo-web-browser + the mypact:// scheme or the @better-auth/expo client,
and a dev build (not Expo Go).

My loose plan: follow the docs checklist to provision both consoles, then
wire the buttons to Better Auth's social sign-in, native-first via
@better-auth/expo.

Grill me hardest on:
- Account linking: the same email arriving via Google when a password
  account exists — what are Better Auth's linking rules and is there a
  takeover risk?
- Apple private relay emails: friends are invited by email, so a relay
  address makes that user effectively un-invitable. Do we need
  invite-by-username/link first?
- Apple client secrets are 6-month JWTs — who rotates them and how do we
  notice expiry?
- Web: redirect vs popup, and what happens to the bearer-token flow when
  the OAuth callback lands on the server, not the app?
- Testing story: dev build required — what's the local loop for iOS and
  Android?
- Sequencing: is this slice even worth doing before check-ins and the
  cron land?
```

---

## 3. Profile & settings — closing the real slice's gaps — ✅ COMPLETED 2026-09-14

**Outcome:** grilled to twenty-nine decisions; ADR-0025 (a username is a
display name, not a handle), ADR-0026 (profile writes are server-confirmed;
the device owns only the timezone; server-owned fields are dealt at creation —
extending ADR-0012) and ADR-0027 (the reminder opt-out lives on the account
and governs only the daily reminder) record the durable ones, CONTEXT.md
gained Username, Tint, Timezone and Daily reminder (and Provisional username
lost the word "handle"), and PRD #39 (`ready-for-agent`; sub-issues #40
server, #41 client, #42 the Account section) carries the full implementation
spec. The handle question is answered against the prompt: a username is a
display name — 3–50 characters, any case, not unique, validated by one server
helper (`normalizeUsername`) at sign-up and PATCH, the `@` gone, `deleted`
reserved for tombstones — so lookup-by-handle, a tombstone-aware index and a
first-sign-in picker never exist. Profile writes stop lying: `updateProfile`
awaits the PATCH and adopts what the server returns, errors show inline,
nothing is optimistic, and the profile refetches with the graphs on launch
and foreground (`refreshMe`). The device still owns the timezone but the
server holds it — a differing zone is PATCHed on launch and foreground and
adopted only from the response, before the Sweep runs. `tintIndex` becomes a
server-owned fact dealt once in a `user.create.before` hook from a hash of
the address (`tintFor`), for every sign-in method. `remindersEnabled` moves
onto the account as a Better Auth field with one meaning: the daily nudge,
never the accountability pushes. Email change is slice 1's two-inbox code
flow surfaced as a `change-email` modal, session kept; password change
rotates the token and signs other devices out; deletion stays in the Danger
zone. Feeds slice 9: the reminder flag's scope. Feeds slice 2: provisional
names pass the same rule; tint comes from the hook, not `mapProfileToUser`.
The prompt below is kept as the historical record of what was probed — do not
copy it into a new session.

**Build status (ADR-0031, 2026-09-16): deferred.** #39–#42 carry
`deferred`. Trigger: a real user hits one of its gaps (a lost save, a wrong
tint, change-email — which rides on slice 1's codes); otherwise it is
bundled with slice 1. The Ledger (slice 6) relies only on the timezone the
device already PATCHes on launch.

```text
Grill me on my plan to close the gaps in the profile/settings slice, which
is real (GET/PATCH /users/me) but has soft spots.

Ground yourself in these first:
- server/routes/users.ts and server/routes/shared.ts
- server/auth.ts:22-28 (additionalFields: timezone input:true;
  notificationTime and tintIndex input:false)
- src/app/settings.tsx:44 (fire-and-forget updateMe)
- src/app/_layout.tsx:56-91 (launch fetchMe re-adopts the server profile;
  the device clock overwrites timezone locally and via PATCH)
- src/store/types.ts (User)

Where things stand: username/timezone/notificationTime round-trip for
real. But (a) profile writes are fire-and-forget — a failed PATCH silently
reverts on the next launch's fetchMe; (b) the user-avatar tintIndex is in
the schema and wire shape yet nothing can ever set it (sign-up
input:false, PATCH has no such field), so every real user renders with
tint 0 — pacts got their own client-chosen tintIndex in slice 5, avatars
did not; (c) remindersEnabled is device-local only — the future push
scheduler can't see opt-outs; (d) usernames have no uniqueness constraint;
(e) email is immutable; (f) the device clock owns timezone and overwrites
it locally and via PATCH on every launch.

My loose plan: surface save failures, assign tintIndex at sign-up
(hash of user id?) or make it user-editable, sync remindersEnabled to the
server ahead of push, and decide whether usernames are handles.

Grill me hardest on:
- Is username a unique handle (the UI renders "@name") or a display name?
  Friend flows key on email, so uniqueness is cosmetic today — but is it
  once notifications/push copy says "@nicklas missed a day"?
- Save-failure UX: blur-save with a toast? explicit save? optimistic with
  retry? What does multi-device last-write-wins do to notificationTime?
- tintIndex ownership: server-assigned identity color vs user-picked —
  friends see it, so consistency across devices matters.
- Why keep timezone in PATCH at all if the device always overwrites it?
- Email change (depends on verification from slice 1) and account
  deletion — where do they live in settings?
```

---

## 4. Friends — the remaining mock edges on a real slice — ✅ COMPLETED 2026-09-14

**Outcome:** grilled to twenty-three decisions; ADR-0009/0010/0011 record
the durable ones (block authorship and unblock; honest witness lookup;
friend events and discovery cadence), CONTEXT.md gained Blocker, Unblock and
Strangers, and PRD #14 (`ready-for-agent`, sub-issues #15 server, #16
client, #17 discovery) carries the spec. Blocking gets an author:
`blocked_by_id` lands in migration 0003, the block route stamps it and refuses
to re-block, `DELETE` refuses blocked rows (closing a hole where the blocked
party could erase a block), `GET /friends` grows a `blocked` partition only
the blocker sees, and blocker-only `/unblock` soft-deletes the row so the pair
return to strangers under the ADR-0002 index — severed contracts stay
cancelled (ADR-0007 extended). Block becomes reachable from the friend row
through a Remove / Remove & block sheet; outgoing requests gain Withdraw; the
blocked side observes exactly a removal, and `duplicate` gets neutral copy
with a "you've blocked them" hint for the blocker. Enumeration is accepted,
not hidden: `not_found` stays because the endpoint is authenticated, Better
Auth 1.6's sign-up already answers 422 for an existing email, and
always-say-sent would fabricate a request that never existed; slice 1 must
rate-limit `/friends/requests` itself (Better Auth's limiter never sees Hono
routes). Discovery stays passive but gets a pulse: launch and foreground
refetch of both graphs, actionable tab badges (Friends = incoming requests,
Pacts = incoming proposals), no polling; the bell stays unread notifications.
No notification rows; slice 8 inherits the taxonomy — `friend_request` on
send, `friend_accepted` on accept, nothing for decline, withdraw, remove,
block or unblock. No pagination. The prompt below is kept as the historical
record of what was probed — do not copy it into a new session.

**Build status (ADR-0031, 2026-09-16): split.** #17 (launch/foreground
refetch, actionable badges) ships with the 6 → 7 → 8 chain as slice 8's
discovery-cadence prerequisite — ADR-0011 is implemented in full by #17 and
#37. #14–#16 (block authorship, unblock, the friend-row block sheet, honest
duplicate copy) carry `deferred`; trigger: with slice 1, before strangers
can meet. #37 lands without #15.

```text
Grill me on my plan for the remaining rough edges of the friends slice —
the lifecycle is real and tested, but its surroundings are still mock.

Ground yourself in these first:
- server/routes/friends.ts (full lifecycle, ADR-0002 pair index; since
  #13 the block mutation also severs pacts/proposals between the pair)
- docs/adr/0002-friendship-unordered-pair.md and
  docs/adr/0007-friendship-transitions-vs-pacts.md
- src/store/use-store.ts:345-375 (refreshFriends) + src/lib/friends.ts
  (pure normalization over real server ids, ADR-0005)
- src/screens/friends.tsx (tab-focus refetch, decline sheet)
- server/routes/friends.test.ts

Where things stand: request-by-email, accept/decline/block/remove all hit
Postgres with real tests, and since slice 5 a block atomically severs the
pair's live contracts — active pacts cancel, pending proposals decline
(ADR-0007) — while remove stays housekeeping. Edges: the server writes no
notification rows and the client fabricates none for friend events, so an
incoming request is discoverable only by opening the Friends tab (no
badge, no push). Blocking is reachable only from the decline sheet on
incoming requests (the server allows blocking accepted friends; the UI
doesn't), there is no unblock, and the send-request response reveals
whether an email has an account (enumeration).

My loose plan: server writes notification rows on request/accept (lands
with slice 8), some badge signal for incoming requests, block from the
friend row, and reconsider the not_found response.

Grill me hardest on:
- Email enumeration vs honest UX: "no one with that email has an account"
  is genuinely useful copy. Always-say-sent? Invite links instead?
- Discovery cadence: is tab-focus refetch enough until push exists, or
  does the home badge need to poll something?
- Block semantics: contract severance is decided and shipped (ADR-0007,
  #13) — what remains is unblock (none exists) and what the blocked side
  observes. Does either need to land before push notifications do?
- Does GET /friends need pagination before we care?
```

---

## 5. Pacts — from device-local illusion to server-backed — ✅ COMPLETED 2026-07-03

**Outcome:** grilled to ten decisions; ADR-0006/0007/0008 record the durable
ones, CONTEXT.md gained the Pact vocabulary (Creator, Solo/Mutual pact, Twin,
Proposal, Partner), and PRD #10 (`ready-for-agent`) carries the full
implementation spec. Mutual pacts become consent-gated: a Proposal is a single
pending row owned by the proposer; acceptance materializes the partner's twin
transactionally and re-anchors dates to the accepter's local today with
`endDate = start + duration − 1` (fixing an off-by-one that made every
"30-day" pact span 31 due days); decline is a hidden tombstone, withdrawal a
soft-delete; either partner voiding an active mutual voids the other's active
twin (completed twins stand). Solo pacts stay unilateral — the friendship is
the keeper's consent. Remove leaves contracts standing; block severs all live
contracts between the pair (ADR-0007). Keepers get full transparency as the
end-state; this slice ships the keeping list + proposal surfaces with a
terms-only keeper detail until check-ins sync. The engine narrows to
`creatorUserId === meId` (killing the fabricated-twin miss-recording bug and
pre-empting keeper-device fabrication over synced pacts), with interim
creator-called `/complete` + `/settle` transition endpoints until the slice-7
cron; keeper breach nudges stay honestly dark until then. Migration: persist
v6 discard-all (v4/v5 precedent) — the sentinel rewrite was already moot per
ADR-0005. No notification rows this slice: the four lying copy sites get
honest copy; slice 8 owns the taxonomy (it needs new enum types for
proposal/void events). Sync stays the hand-rolled friends idiom; the README's
React Query promise is withdrawn (ADR-0008). Feeds slice 6: the server
"today in tz X" helper, unique-index idempotent optimistic sealing, keeper
`progressValue` visibility, reconciling device-local check-ins at sync, and
the still-open backfill contradiction. Feeds slice 7: `/complete` + `/settle`
become cron-internal or die; the keeper-nudge dark window ends. The prompt
below is kept as the historical record of what was probed — do not copy it
into a new session.

**Build status (ADR-0031, 2026-09-16): shipped** 2026-07-03 (#11/#12/#13).

```text
Grill me on my plan to move pacts server-side — the biggest gap in the
app. Today they are a device-local illusion even in API mode.

Ground yourself in these first:
- server/db/schema.ts:86-117 (pacts table, unused)
- src/store/use-store.ts (createPact, cancelPact; note the local twin
  fabrication for mutual pacts)
- src/app/create.tsx (keeper picker, "Your keeper is notified" copy)
- src/store/use-auth.ts:104-112 (signOut → resetLocal wipes pacts)
- docs/adr/0003-client-identity-sentinel.md (ME sentinel vs real ids)
- README "Pacts" + "Backend status"; docs/backend-setup.md "Not wired yet"

Where things stand: createPact/cancelPact are pure zustand+AsyncStorage in
both modes. In API mode: pacts die on sign-out (resetLocal), never sync
across devices, and the keeper — a real server friend — never learns the
pact exists. Mutual pacts fabricate the friend's twin locally on MY
device; the friend never receives it. Pact rows mix id spaces: creator is
the ME sentinel, keepers are real server ids. Client entity ids embed
Date.now().

My loose plan (per README): pact endpoints (create incl. transactional
mutual twin, list mine+keeping, get, cancel with twin cascade), store
actions become server mutations, keeper gets read access, engine keeps
running over synced data until slice 7.

Grill me hardest on:
- Mutual-pact consent: server-side, creating a twin unilaterally commits
  ANOTHER USER to a habit. Propose/accept flow, or keep it unilateral?
  This is the biggest product decision in the slice.
- Migration: what happens to existing device-local pacts on first launch
  after this ships — upload, discard, or prompt? And the ME-sentinel →
  real-user-id rewrite of persisted rows.
- Offline: the app currently works fully offline. Does pact creation go
  online-only, or offline-first with a sync queue? What does that do to
  check-ins (slice 6)?
- Keeper visibility scope: full pact + check-in history, or progress only?
- Cancellation of a mutual pact: may either twin's owner void both? Who
  gets told?
- Whose timezone computes startDate/endDate?
- React Query (new dependency, per README) vs hand-rolled sync like
  refreshFriends — pick one pattern before three slices copy it.
```

---

## 6. Check-ins — sealing against the server — ✅ COMPLETED 2026-09-14

**Outcome:** grilled to twenty-five decisions; ADR-0012/0013 record the
durable ones (the server-authoritative ledger with open/closed days and
conflict-tolerant writes; the server-side Sweep, device-triggered until the
cron), CONTEXT.md gained the Ledger vocabulary (Check-in, Seal, Miss,
Ledger, Due day, Open/Closed day, Grace window, Sweep, Settlement), and PRD
#18 (`ready-for-agent`, sub-issues #19 server ledger, #20 server Sweep, #21
client + docs) carries the spec. The clock of record is the server's, with
the user's stored timezone; the client sends only the day it is sealing.
`sealableDates` — today, plus yesterday until 00:30 local — is the one
definition of an open day: open days seal, closed days miss, never the
reverse; the README's 7-day backfill is withdrawn and `canBackfill` deleted;
the ledger is immutable, one row per pact per day for both shapes. Every
ledger write is a conflict-tolerant insert — first writer wins — which
settles double taps, retries, two devices and the seal-versus-sweep race at
00:30 (the seal adopts the existing row, even a `failed` one). Sealing is
online-only and optimistic with an honest rollback; no outbox. The forcing
fact — a server-replaced cache wipes locally recorded misses — moved the
miss and settlement rules server-side now: `POST /pacts/sweep`, unit-tested,
creator-triggered on launch until the cron sweeps everyone; goal completion
happens in the seal transaction; the interim `/complete` and `/settle`
retire. `GET /pacts` carries the whole ledger, so keepers see every seal and
miss. Persist v7 discards device-local history. Feeds slice 7: the deadline
function, the insert idiom, an idempotent sweep, escalation computed never
stored. Feeds slice 8: the local notice minting is the last thing
`engine.ts` does. The prompt below is kept as the historical record of what
was probed — do not copy it into a new session.

**Build status (ADR-0031, 2026-09-16): next — first in the build order.**
#18 with #19 → #20 → #21 is the PRD to start today. Migration numbers
quoted in deferred issues reserve nothing; the next free number is yours.

```text
Grill me on my plan to move check-ins (seals + goal progress) server-side.
The daily core action is enforced client-side only today.

Ground yourself in these first:
- server/db/schema.ts:125-146 (check_ins: unique (pact,user,date),
  timezone column, immutable — still unused)
- src/store/use-store.ts:181-237 (checkIn action: today+grace only,
  one-per-day via array scan, creator-only; a goal hitting target flips
  status optimistically and pushes the interim /complete)
- server/lib/dates.ts (todayInTimezone — slice 5's server-side "today in
  tz X" helper, ready for date-rule validation)
- src/lib/dates.ts (local date keys, 00:00-00:30 grace window)
- src/lib/engine.ts:218-221 (canBackfill — defined, never called)
- src/components/goal-log-sheet.tsx; README "Check-ins"
- docs/adr/0006-mutual-pact-consent.md (each twin is its own row —
  partners seal their own)

Where things stand: pacts are server rows (slice 5) but sealing is still
device-local — the checkIn action enforces every rule client-side and
writes AsyncStorage; check-ins are wiped on sign-out and never reach the
keeper (keeper detail is terms-only until this slice). A goal reaching
target already round-trips: optimistic local flip, interim /complete,
refresh. The schema is ready and stricter-than-nothing (unique index),
but no route writes it. Slice 5 hands this slice: the server today-in-tz
helper, unique-index idempotent sealing, keeper progressValue visibility
(full transparency is decided), and reconciling device-local check-ins at
first sync. Spec mismatch worth settling: README still says back-fill is
allowed up to 7 days; the store only ever allows today + the grace
window; canBackfill is dead code embodying the README rule.

My loose plan: POST /pacts/:id/check-ins with {date, progressValue,
timezone}; server validates ownership, pact status, and the date rules in
the user's claimed timezone; unique-violation maps to idempotent success;
goal completion flips pact status in the same transaction, retiring the
interim /complete for goals (notification rows stay out — slice 8 owns
the taxonomy).

Grill me hardest on:
- Whose clock is truth: the server validates a client-supplied local date
  against a client-supplied timezone — trivially spoofable. Is streak
  cheating in our threat model at all, and what's proportionate?
- The grace window server-side: 00:00-00:30 local — validated how, and
  does it race the slice-7 cron that fails yesterday at 00:30?
- Resolve the backfill contradiction: 7-day rule or today-only? One
  answer, then delete canBackfill or wire it.
- Offline sealing: this is THE daily action. Online-only sealing on a
  subway breaks a streak. Queue-and-sync (with the unique index as the
  dedupe) or accept online-only?
- Immutability: no un-seal, no editing progressValue — confirmed as
  product, including mis-taps?
- Keeper reads: full transparency (progressValue included) was decided in
  slice 5 — what endpoint shape serves it, and does any of the creator's
  pre-slice device-local history ever become visible to them?
```

---

## 7. Accountability engine — retiring engine.ts for server cron — ✅ COMPLETED 2026-09-14

**Outcome:** grilled to twenty-six decisions; ADR-0021 (the Sweep on a
Vercel cron for every Creator, extending ADR-0013) and ADR-0022
(accountability notices derive from the ledger, never from the trigger)
record the durable ones, CONTEXT.md's Sweep entry is amended and gains Cron,
and PRD #32 (`ready-for-agent`, sub-issues #33 server + deploy config, #34
client + docs) carries the spec. The Sweep becomes universal:
`GET /api/cron/sweep`, guarded by Hono's timing-safe `bearerAuth` on
`CRON_SECRET` (required in production, dev fallback) and mounted ahead of
the session middleware, loops the very function `POST /pacts/sweep` runs —
`sweepCreator` — over every Creator with an active pact, one transaction
each, failures isolated and reported (500 when any). Vercel facts set the
cadence: Hobby allows daily jobs with hour-level jitter, so two daily UTC
jobs (01:00, 09:00) bound the lag to a few hours for Europe and the
Americas; a third job or a Pro `*/30` cron are config-only levers. The
device trigger stays as the creator's fast path — dual triggers are harmless
because catch-up, duplicate and overlapping runs are idempotent by
construction (whole-term coverage, conflict-tolerant inserts, conditional
updates): no locks, no run ledger, no chunking, no counters, no proposal
expiry. The forcing fact — a cron that authors misses first silences the
creator's own notice — moved notice minting off the sweep response: notices
derive from each refresh's ledger delta, `engine.ts` retires as
`notices.ts`, the dual-author question is moot, and
`server/lib/ledger.test.ts` plus the cron route tests are the executable
spec. Keeper visibility is current within the cadence; keeper nudges wait
for slice 8, which inherits the event list. Feeds slice 9: the cron route
pattern, and the fact that local-time reminders are not schedulable on
Hobby. The prompt below is kept as the historical record of what was probed
— do not copy it into a new session.

**Build status (ADR-0031, 2026-09-16): next — second in the build order,**
after #20. #32 with #33 → #34.

```text
Grill me on my plan to replace the client-side accountability engine with
server cron — miss detection, breach escalation, and pact settlement.

Ground yourself in these first:
- src/lib/engine.ts (the whole stand-in: miss recording, ≥3 trailing
  misses escalate, 80% settlement verdicts, grace handling — creator-only
  and reporting transitions instead of flipping them since slice 5)
- src/store/use-store.ts (runReconcile + pushDurableTransitions: misses
  and breach notices stay local; completions/settlements push the interim
  endpoints, then one refresh)
- src/app/_layout.tsx:56-68 and 93-101 (runs on launch + foreground,
  dedupes per day+grace stamp)
- README "Accountability engine"; docs/adr/0001 (Vercel cron plan)
- CLAUDE.md "Scheduler engine" note (rules must stay in sync with README)

Where things stand: reconciliation only happens when a user opens their
own app. The engine is creator-only since slice 5: kept pacts now sync to
the keeper's device but their check-ins don't, so keeper-perspective
breach notices stay deliberately dormant until the cron owns them (honest
darkness over fabricated data). Durable transitions are not flipped
locally either — the engine reports them and the store pushes the interim
/pacts/:id/complete and /pacts/:id/settle endpoints, which this slice
must absorb into the cron or delete; an expired goal pact below target
has no interim endpoint at all and simply waits for this slice. There is
no server scheduler of any kind. Slice 5 landed; still blocked on slice 6
(server-side check-ins).

My loose plan (per ADR): Vercel cron hitting authed Hono routes on a
cadence, sweeping users whose local midnight+grace just passed; the cron
becomes the sole author of failed check-ins, breach notifications, and
settlement; engine.ts retires outright (demo mode is gone — nothing else
needs it).

Grill me hardest on:
- The timezone sweep: users at :30/:45 offsets; hourly vs 15-min cron;
  what do Vercel's plan tiers actually allow for cron frequency and
  function duration, and does a full-user sweep fit?
- Idempotency and catch-up: a missed cron run, a redeploy mid-sweep, or
  Vercel retrying — what makes double-processing harmless?
- The 00:30 boundary race: cron fails yesterday at exactly the moment a
  user seals it. Unique index arbitration or explicit locking?
- Escalation state: trailing-consecutive-misses computed per sweep or
  stored as a counter?
- The transition: client engine and cron both writing failed rows for the
  same day — dual-author period or hard cutover flag?
- Until the cutover, engine.ts and the cron coexist with README as the
  only shared spec — do the engine's vitest rules become the cron's
  suite, and what proves the engine safe to delete?
- Cron route auth (CRON_SECRET header?) so nobody else can trigger sweeps.
```

---

## 8. Notifications & inbox — real rows, real timestamps — ✅ COMPLETED 2026-09-14

**Outcome:** grilled to twenty-seven decisions; ADR-0023 (server-written
notification events — extending ADR-0011, fulfilling ADR-0013 / ADR-0022)
and ADR-0024 (the inbox is a log, not a queue) record the durable ones,
CONTEXT.md gained Notification, Inbox, Unread, Nudge and Reminder, and PRD
#35 (`ready-for-agent`; sub-issues #36 server routes + copy module + enum
migration, #37 server writers, #38 client + docs) carries the full
implementation spec. Rows are server-written, inside the transaction of the
change they announce, through one `notify` helper — the client never
composes a notification again (`notices.ts`, the "You voided" self-note and
the optimistic goal note die; persist v8 wipes the display-string rows).
Copy is composed once, server-side, and stored as written. The taxonomy
grows once, by four types (`keeper_named`, `pact_proposed`,
`pact_accepted`, `pact_voided`), under one principle: user actions notify
the counterpart, record events notify both parties — so keepers finally
hear of misses, settlements, completions, namings and voidings, and
ADR-0006's "naming a keeper notifies" becomes true; refusals, severances
and the daily reminder write nothing (the enum keeps `daily_reminder`
because Postgres cannot drop it). The inbox is a log, not a queue: rows are
immutable except per-account `readAt` (answering a request or proposal
reads its row), nothing is retracted, dangling links land on the existing
not-found screen, `GET /notifications` returns the newest 100 with no
purge, and the bell counts unread rows in that window on ADR-0011's
launch/foreground/tab-focus/post-mutation cadence — no polling. Timestamps
are ISO instants rendered by a hand-rolled formatter (Hermes lacks
`Intl.RelativeTimeFormat`). Feeds slice 9: every row is a push candidate
carrying its stored copy; the hook is post-commit on `notify`. The prompt
below is kept as the historical record of what was probed — do not copy it
into a new session.

**Build status (ADR-0031, 2026-09-16): next — third in the build order.**
#35 with #36 → #37 → #38; #17 lands before #38. #37 lands without #15
(`/unblock` does not exist yet, so there is nothing to keep silent) and its
#25-dependent criterion is moot until deletion lands. Slice 8 is the last
scheduled slice — the social loop is closed when it ships.

```text
Grill me on my plan to back the inbox with the server, including a
breaking shape change: timestamps are currently display strings.

Ground yourself in these first:
- server/db/schema.ts:148-165 (notifications table, unused) and :48-54
  (the 5-type enum — nothing for proposal/void events yet)
- src/store/types.ts:60-78 (sentAt: 'Just now' / 'Today · 09:12',
  readAt: 'read' — display strings, not timestamps)
- src/store/use-store.ts (markRead/markAllRead; every site that fabricates
  notifications: checkIn's optimistic goal-completed note, cancelPact's
  broken-contract note, runReconcile + pushDurableTransitions)
- src/app/inbox.tsx and src/screens/home.tsx (unread badge)

Where things stand: every inbox row is client-fabricated and persisted in
AsyncStorage (account-scoped, wiped on sign-out). The inbox only ever
shows what local code mints: checkIn's optimistic goal-completed note,
engine breach notices for pacts you created, completion/settlement notes
after the interim endpoints confirm, and cancelPact's broken-contract
note. Friend and proposal events write nothing — slice 5 chose honest
silence over fabricated rows and deferred the proposal/void taxonomy
here. daily_reminder rows exist nowhere (the seeds died with demo mode).
The server table is ready but route-less.

My loose plan: GET /notifications (paginated) + mark-read/mark-all-read;
rows written server-side by the friend routes, check-in completion, and
the slice-7 cron; client types move to ISO timestamps with a relative
formatter at render; unread badge derives from the server.

Grill me hardest on:
- The type migration: AsyncStorage accumulates display-string rows minted
  since the v6 wipe — migrate them to ISO, or wipe again (the v4/v5/v6
  precedent is discard)?
- The deferred taxonomy: which proposal/void events earn a row (received,
  accepted, declined, twin voided?), and does the enum grow once or per
  slice?
- Transition merge: while the pre-cron client engine still fabricates
  rows, how do local and server rows coexist without duplicates?
- Badge freshness: the unread count sits on the home header — poll on
  foreground? on tab switch? push-driven later?
- Retention and pagination: infinite inbox or a 30-day window?
- Dangling deep links: pactId/friendId are set-null FKs — what does a
  notification pointing at a deleted pact render?
- Should the daily reminder write an inbox row (the schema's
  daily_reminder type implies one; the real local notification writes
  none)?
- Read state across devices: readAt as timestamp — good enough?
```

---

## 9. Reminders & push — from local stand-in to FCM/APNs — ✅ COMPLETED 2026-09-14

**Outcome:** grilled to thirty-three decisions; ADR-0028 (push rides the
Expo push service through one hand-rolled client; a push token belongs to a
session; dead tokens pruned from tickets and a daily receipts cron; no web
push), ADR-0029 (a push is a knock, not a record — every row pushed once
after its transaction commits, awaited and best-effort; the foreground
swallow; one routing rule for inbox and push; the badge is the inbox
window's unread count on both sides — fulfilling ADR-0024's badge
consequence and ADR-0011's real-time trigger) and ADR-0030 (the daily
reminder stays local and honest — fulfilling ADR-0027 and ADR-0024,
superseding ADR-0021's "reminders need Pro" in effect) record the durable
ones, CONTEXT.md gained Push and Push token and amended Reminder, Daily
reminder and Session, and PRD #43 (`ready-for-agent`; sub-issues #44
server tokens + Expo client, #45 server post-commit delivery + receipts
cron, #46 owner provisioning (`ready-for-human`), #47 client push, #48
client honest reminder) carries the full implementation spec. The loose
plan is turned around on its own facts: the daily reminder never becomes a
push — Hobby cannot hit a minute and the phone already can — so the local
notification stays and becomes honest, planned by the device from its pact
cache for the next fourteen days: only days a seal is due, gone once today
is sealed, naming the pact; no reminder cron on any plan, no double
delivery because there is one reminder. Push carries the nine notification
events: every row is pushed once, after its transaction commits, awaited
and best-effort through one hand-rolled Expo push client (`expo-server-sdk`
is ESM-only, Node ≥ 22.12) with enhanced push security required in
production. A push token belongs to a session — `push_tokens` cascades from
`session` and `user`, so sign-out, password change, reset and deletion
revoke tokens with no client code; one `PUT` per launch and foreground
re-registers, a denied permission deletes, `DeviceNotRegistered` tickets
prune at send time and a daily receipts cron prunes the rest. An open app
swallows pushes and refreshes; a tap routes through the inbox's own rule;
the badge is the window's unread count on both sides. Web gets nothing.
Feeds slice 2: bundle ids and the APNs key live in EAS. Feeds slice 3:
`registerPush()` after the password-change token swap. The prompt below is
kept as the historical record of what was probed — do not copy it into a
new session.

**Build status (ADR-0031, 2026-09-16): deferred.** #43–#48 carry
`deferred`. Trigger: slice 8 is live and Keepers ask to hear of misses
without opening the app; needs the owner provisioning in #46 and a dev
build. The honest local reminder (#48) waits too — today's daily reminder
stays as it is.

```text
Grill me on my plan to take reminders from a single local notification to
real remote push.

Ground yourself in these first:
- src/lib/reminders.ts (including the header comment on Expo Go/Android
  constraints — remote push needs a dev build since SDK 53)
- src/app/settings.tsx (reminder toggle + 11 fixed preset times)
- server/auth.ts additionalFields (notificationTime, timezone already
  stored server-side; remindersEnabled is NOT)
- README "Notifications"; docs/adr/0001 (FCM after cron)

Where things stand: one daily local notification, silently no-op on web
and Android Expo Go. No push tokens, no token registry table, no remote
delivery. The server knows when to remind (notificationTime + timezone)
but not whether the user opted out.

My loose plan: expo-notifications push tokens into a device_tokens table;
the slice-7 cron family sends the daily reminder at each user's local
notificationTime plus event pushes (breach, completion, friend request);
the local scheduled notification retires in API mode.

Grill me hardest on:
- Double delivery: local + remote both firing during the transition — how
  is the local one disabled, and is it worth keeping as offline fallback?
- Expo push service vs raw FCM/APNs — operational tradeoffs on Vercel.
- Token lifecycle: multiple devices per user, rotation, sign-out revoking
  the right token, dead-token cleanup from receipt errors.
- Content: "Your morning run awaits its seal" needs server-side pact
  knowledge — slice 5 delivered that, so the sender (slice 7's cron
  family) is the remaining dependency; what ships before it?
- Does remindersEnabled=off silence only the daily reminder, or breach
  and friend pushes too? (Product decision; also needs the slice-3 sync.)
- Permission-denied devices: does the server keep sending into the void?
- Web: skip push entirely, or web-push later?
```

---

## 10. Demo mode — keep, shrink, or sunset — ✅ COMPLETED 2026-07-02

**Outcome:** grilled first, answered hardest: position (d) plus the sentinel
unwind. Demo mode was deleted outright — API-only app, fail-fast startup,
persist v4 wipe (ADR-0004, issue #8) — and the client then adopted the real
server id as its identity, retiring ADR-0003's `'u-me'` sentinel from all
domain rows with a pure, unit-tested friends normalization
(`src/lib/friends.ts`) and a persist v5 wipe (ADR-0005, issue #9). PRD #7
records the full decision set; both issues closed. This also settles the
ADR-0003 debt probes in slices 4 and 5 (true Requester/Addressee orientation
is stored; no sentinel-to-real rewrite awaits the pacts slice) and replaces
the CLAUDE.md verification loop with the three-process real-stack workflow.
The prompt below is kept as the historical record of what was probed — do
not copy it into a new session.

**Build status (ADR-0031, 2026-09-16): shipped** 2026-07-02 (#8/#9).

```text
Grill me on what offline demo mode should become as the backend absorbs
the domain — every server slice doubles the code paths today.

Ground yourself in these first:
- src/store/seed.ts (the whole parallel universe: 6 users, 5 friendships,
  7 pacts incl. keeper/mutual storylines, ~100 check-ins, 5 notifications)
- src/store/use-store.ts:99-118 and 531-565 (freshState, DATA_MODE
  partition, merge/migrate guards between demo and API datasets)
- src/store/use-auth.ts (mock sessions)
- Every apiEnabled branch in use-store.ts (friends actions already fork;
  pacts/check-ins/notifications forks are coming)
- CLAUDE.md "Verifying changes" (web verification leans on demo mode);
  README "Backend status" ("offline demo mode keeps working throughout")

Where things stand: demo mode is a commitment, not a fallback — mock
auth, seeded data, the engine as its scheduler, demo-only reset UI, and a
persist-layer dataMode wall so the two universes never bleed. ADR-0003's
ME sentinel exists largely to serve this duality. Once cron lands, the
engine's rules live twice (engine.ts for demo, server for real) with the
README as the only shared spec.

My loose plan: none yet — that's what I want stress-tested. Candidate
positions: (a) keep demo mode first-class forever (App Store review,
instant showcase, dev-without-Docker, CLAUDE.md verification loop);
(b) freeze it as a read-only tour; (c) replace it with a server-seeded
demo account; (d) sunset it once pacts sync.

Grill me hardest on:
- Who is demo mode actually for, concretely, per audience — and which
  audiences justify N parallel code paths?
- The drift problem: what test or spec artifact keeps engine.ts and the
  server cron enforcing the same rules? (Neither has tests today.)
- What demo mode costs each new slice in branches, and whether a seam
  (one data-layer interface, two implementations) beats scattered
  apiEnabled forks before three more slices copy the pattern.
- If it stays: does it need its own tests, and does "Reset demo data"
  remain the only reseed path?
- If it goes: what replaces the CLAUDE.md web-verification workflow and
  the App Store review story?
- When pacts sync, does the ME sentinel unwind (per-account real ids) or
  does demo mode force keeping it forever?
```
