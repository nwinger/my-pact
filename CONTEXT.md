# My Pact

Domain glossary for My Pact — a social habit-tracking app where friends witness
and hold each other accountable to time-boxed commitments.

## Friendship

**Friendship**:
The bond between two users. Undirected — at most one friendship exists per
unordered pair of users — even though a row records who asked (see Requester /
Addressee). Its status is `pending`, `accepted`, `declined`, or `blocked`
(which also records its Blocker).
_Avoid_: "friend request" for the stored record — a request is just a *pending*
friendship, not a separate entity.

**Requester**:
The user who initiated a friendship. A storage role that captures direction; it
does not make the relationship directional.

**Addressee**:
The user a friendship request was sent to — the one who accepts or declines.

**Incoming request**:
A pending friendship seen from the addressee's side (someone asked *me*).
_Avoid_: "received request".

**Outgoing request**:
A pending friendship seen from the requester's side (I asked *them*).
_Avoid_: "sent request".

**Blocker**:
The participant who blocked a friendship. A storage role like Requester /
Addressee: the row records it (`blocked_by_id`) because only the Blocker may
lift the block, and only the Blocker ever sees the blocked row. A block
severs every live contract between the pair (ADR-0007) and bars requests in
both directions. _Avoid_: "blocked friend" for the row's other side — they
are not told; to them it is a removal.

**Unblock**:
The Blocker lifting their block. It soft-deletes the row, so the pair become
Strangers — nothing is restored: the friendship is not re-accepted and the
contracts severed at block time stay cancelled. _Avoid_: "unfriend" (that is
remove) and "restore".

**Strangers**:
Two users with no live friendship row — never bonded, removed, declined, or
unblocked. Either may send a request; the ADR-0002 index sees no row. The
state remove and unblock both return a pair to. _Avoid_: "unfriended" as a
state — it is the transition, Strangers is where it lands.

**Witness**:
The product word for a friend — someone bound to you who can see and vouch for
your pacts. The Friends screen labels the accepted list "Witnesses".
_Avoid_: follower, contact.

**Keeper**:
The one friend a given pact names as its accountability holder. Narrower than a
Witness: every keeper is a friend, but a keeper is scoped to a single pact.
A keeper sees the pact whole — terms, every seal and miss, progress — because
naming them *is* the consent to be seen — and naming them tells them
(ADR-0023); witnessing requires sight.
_Avoid_: using "witness" for this role — a keeper is a specific job on a pact,
not the general bond.

## Pact

**Pact**:
A time-boxed commitment to a habit, made by its Creator and witnessed by a
Keeper. Two shapes: frequency (check in on chosen weekdays) and goal (log
progress toward a target). _Avoid_: "habit" for the stored record — the habit
is the behavior; the pact is the contract around it.

**Creator**:
The user a pact binds — the one who checks in on it. Every pact has exactly
one.

**Solo pact**:
A pact binding only its Creator (the default shape). The Keeper witnesses but
is not bound; their consent to witness is the friendship itself, so creating
one is unilateral.

**Mutual pact**:
A pact two friends enter together. It begins as a one-sided Proposal and
becomes two linked Twins only when the Partner accepts — it binds no one until
then; commitment to act always requires that user's own agreement. It dies as
one contract too: either partner voiding their twin voids the other's, though
a twin that already completed stays completed.

**Twin**:
One partner's half of a mutual pact. Each partner is the Creator of their own
twin and the Keeper of the other's.

**Proposal**:
A mutual pact awaiting the Partner's agreement — just a *pending* mutual pact,
not a separate entity (mirrors "friend request"). Only the proposer's side
exists while pending, and a proposal that never binds (declined or withdrawn)
leaves no visible record: the Archive holds contracts that existed. Solo pacts
are never proposals. _Avoid_: "invite", "pact request".

**Partner**:
The friend on the other side of a mutual pact: Keeper of my twin, Creator of
their own.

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
account deletion revoke every session at once. A session's Push token dies
with it. _Avoid_: "login" for the stored record.

**Sign-in method**:
The credential a user proves identity with — a password, Google, or Apple.
One user may hold several, all attached to the same account; the server links
a social method to an existing user only when both sides are verified
(ADR-0019). _Avoid_: "login type"; "social account" for the stored row
(Better Auth's row is an `account`; the user is the identity).

**Provisional username**:
The Username the server derives for a social sign-up (from the provider's
given name, else the email local-part, else `signer-xxxx`) so the account is
valid before the user picks their own name in Settings. It passes the same
display-name rule as a typed one. _Avoid_: "display name" as something
different — it is the same `username` field, merely unchosen.

**Relay address**:
The `@privaterelay.appleid.com` address Apple issues when a user hides their
email. A real, unique, forwarding address: friends can invite by it, and the
profile card shows it so the user can share it. Mail to it bounces unless the
sender domain is registered with Apple. _Avoid_: "fake email", "hidden
email".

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
Timezone — held on the account as `remindersEnabled` so every device agrees.
Each signed-in device plans it (see Reminder); no server sends it. Off
silences only this nudge: notices about misses, settlements, requests and
proposals are the contract speaking, not reminders. _Avoid_:
"notifications" for the toggle; "reminder" for an accountability notice.

## Check-ins

**Check-in**:
One row in a pact's Ledger for one calendar day — either a Seal or a Miss.
Immutable and unique per (pact, user, day); there is no un-seal, no edit and
no backfill. _Avoid_: "log entry", "record" for the stored row.

**Seal**:
A `completed` check-in: the Creator marking a due day done while the day is
still open. On a goal pact a seal carries the progress logged that day.
_Avoid_: "check-off", "tick".

**Miss**:
A `failed` check-in: a required day that closed without a seal, recorded by
the Sweep — never by a person. A miss is final. _Avoid_: "skip" (a rest day
is not a miss).

**Ledger**:
Every seal and miss of a pact, in date order — the complete, immutable
record its Creator and Keeper both read. _Avoid_: "history" for the stored
data (history is the screen).

**Due day**:
A day inside a pact's term on which a seal is owed: any weekday in
`daysOfWeek` for a frequency pact; no day is *owed* on a goal pact, though
any day in term may carry a seal. _Avoid_: "required day" in copy.

**Open day / Closed day**:
A day is open from its local midnight in the Creator's timezone until 00:30
the following morning (the Grace window), and closed after that. Only open
days can be sealed; only closed days can be missed. The server judges with
its own clock and the user's stored timezone. _Avoid_: "deadline" for the
stored rule (the deadline is a consequence of the day closing).

**Grace window**:
The thirty minutes after local midnight during which yesterday is still
open. _Avoid_: "grace period" as a separate allowance — it is part of the
day's openness.

**Sweep**:
The pass that closes the books: records a Miss for every closed due day
without a seal and settles pacts whose term has closed. Server code with two
triggers and one author: the Cron runs it for every Creator with an active
pact, and a Creator's own device runs it for their pacts on launch as the
fast path. Safe to run any number of times, from either trigger, overlapping
or not. _Avoid_: "reconcile" (the old engine's word), "engine", "scheduler".

**Cron**:
The scheduled server trigger of the Sweep — Vercel cron jobs calling
`GET /api/cron/sweep` with the `CRON_SECRET`, twice a day in UTC. It
triggers; it does not decide: closedness is judged at run time in each
Creator's timezone, so no run is ever scheduled "at someone's 00:30", and a
late, lost or doubled run only moves *when* a Miss is recorded, never
*whether*. _Avoid_: "scheduler" (nothing is scheduled per user), "job" in
copy.

**Settlement**:
The verdict on a pact whose term has closed: `completed` when at least 80 %
of due days were sealed (frequency) or the target was reached (goal),
`incomplete` otherwise. A goal pact also completes the moment a seal reaches
its target. _Avoid_: "expire" for the verdict.

## Notifications

**Notification**:
One inbox row: an event about the record, written by the server inside the
transaction of the change it announces, with its copy composed there and
stored as written. Immutable except for its read state. Nine events earn
one: a friend request and its acceptance, being named Keeper, a Proposal
and its acceptance, a pact voided by its Creator, misses, and the two
settlement verdicts. _Avoid_: "notice" (the old device-minted word),
"alert", "push" for the stored row (a push is how a row may travel).

**Inbox**:
The newest hundred of a user's Notifications, newest first — a log of what
happened, never a queue of what to do. What awaits an answer lives on the
Friends and Pacts tabs and their badges. Nothing in the Inbox is ever
retracted; a row whose pact or request is gone still says what happened.
_Avoid_: "feed", "activity".

**Unread**:
A Notification without a `readAt`. The bell counts unread rows in the
Inbox window; reading is per account, so every device agrees. Answering a
request or a Proposal reads its row; nothing else reads itself. _Avoid_:
"new", "pending" for a row.

**Nudge**:
The Keeper's side of an accountability Notification — a miss, a settlement,
a completion on a pact they witness. It exists only when the Ledger recorded
the event; the Keeper is never told anything the record does not hold.
_Avoid_: "reminder" (that is the daily local notification, which writes no
row).

**Reminder**:
The daily local notification at the user's notification time, planned by
the device from its pact cache: only on days a seal is due on a pact the
user created, gone the moment the day is sealed, naming the pact. A nudge
to act, not an event about the record — it never becomes an Inbox row and
is never a Push. _Avoid_: "notification" without the qualifier; "push
reminder".

**Push**:
A Notification's knock on a signed-in device: the row's title and body,
sent once through the Expo push service after the row's transaction
commits, to every Push token of the recipient's live Sessions. A knock,
not a record — nothing is stored for it, a lost knock loses nothing, and
the row is what the Inbox shows. An open app swallows the knock and
refreshes instead. _Avoid_: "push notification" for the stored row (that is
the Notification); "alert".

**Push token**:
The Expo push token a signed-in device registers on every launch and
foreground. It belongs to the device's Session — sign-out, password change,
reset and account deletion take it with them — and is pruned when Expo
reports the device gone. A device that has refused notifications holds
none. _Avoid_: "device token" (the native FCM/APNs token, which the app
never stores), "subscription".
