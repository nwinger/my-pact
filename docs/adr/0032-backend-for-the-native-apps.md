# ADR 0032: The backend for the native apps ships as one piece — ledger, cron, notifications, reset, deletion, Apple and Google

Date: 2026-12-28
Status: accepted
Changed by ADR-0033: push is built, and the cron runs every 15 minutes.
Changed by ADR-0034: 80 % only holds when nobody chose a limit.
Changes parts of ADR-0012, 0013, 0014, 0016, 0018, 0019, 0021, 0023 and 0031. Each point below names the one it changes.

## Context

Pact is being rebuilt as two native apps with a new design. On 2026-12-28 the
owner asked for the backend to be extended now, so that everything in that
design has something behind it, said yes to an account deletion that ends the
person's pacts and that friends can see, and asked for sign-in with Apple and
Google. That is the trigger ADR-0031 was waiting for. It scheduled three
slices and deferred the rest; the design needs most of them at once.

ADR-0009 to 0030 were written for the Expo app. Where the design or the native
platforms ask for something else, this ADR says what we built. Where it says
nothing, the older ADR holds. The contract is `docs/api.md`.

## Decision

### Pacts

1. **Three shapes and a free end.** `once` joins `frequency` and `goal`. A pact
   has a last day, a number of days (up to ten years), or no end. A one-time
   pact always has a last day. A chosen last day stays put when a proposal is
   accepted later; a number of days is counted from the acceptance.
2. **Reading closes the days** (changes 0013, 0021). `GET /pacts` and
   `GET /notifications` first run the Sweep for every active pact the caller
   made or holds. There is no `POST /pacts/sweep`. The cron covers people whose
   friends don't look. `/complete` and `/settle` are gone.
3. **Pacts are swept under a row lock** (changes 0021, "no locks"). A check-in,
   a sweep and a cancel on the same pact wait for each other, so nobody hears of
   a miss that a check-in just prevented.
4. **"I didn't make it"** (changes 0012). The person can record a miss on an open
   day of a `frequency` pact. The friend hears of it at once. A `once` pact takes
   it on its last day, and ends there. Before that there is still time, and the
   person can end the pact instead. (Added 2026-12-29: the app had the button on
   one-time pacts, and the server refused it.)
5. **A check-in saved offline counts** (changes 0012, "a miss is final"). With
   `checkedAt` it is accepted for seven days if the day was open at the tap. It
   replaces a miss the Sweep wrote, never one the person reported, and a settled
   pact is counted again. The server has to trust the phone's clock here. The
   friend is told, so a false one doesn't go unnoticed.
6. **80 % still decides `completed` or `incomplete`**, but the inbox only counts
   the days. The design shows no pass or fail.
7. **A nudge**: the Keeper can send one a day per pact while today is open. The
   design draws it; the owner has not confirmed the limit.

### Inbox (changes 0023)

8. Misses go to the Keeper only, and so does a pact that a check-in finished.
   When the Sweep settles a pact both hear of it.
9. `missNotice: "reminder"` holds the news of a miss until the Keeper's own
   reminder time the day after. The row is written with that `sentAt` and hidden
   until then. A late check-in removes a row nobody has seen.

### Accounts

10. **Reset by link, not by code** (changes 0014). The design draws a link in the
    mail. It opens a page on the API's own address, which opens
    `mypact://reset-password`. Mail scanners that follow links do no harm: only
    `POST /auth/reset-password` uses the token.
11. **No verification gate** (0015 stays deferred). It isn't drawn. Anyone can
    sign up with an address that isn't theirs. Point 14 keeps that from turning
    into someone else's Apple or Google sign-in.
12. **Deletion erases more** (changes 0016). The person's own pacts, check-ins
    and friendships are deleted. Pacts a friend made and the person held are
    cancelled and stay with the friend, next to an anonymous "deleted" person.
    Every friend gets `friend_left`. The Apple token is revoked after the commit,
    and a failure there doesn't stop the deletion.
13. **Native ID tokens for both providers** (changes 0018). The iPhone SDK and
    Android's Credential Manager give a Google ID token, so there is no browser
    flow for Google. Apple has no Android SDK, so there it goes through a web
    page, and the app gets a grant that works once and is bound to it with PKCE.
    Better Auth's own social routes are closed, because they skip our checks.
14. **An account is only joined by itself when both sides have confirmed the
    address** (narrows 0019). Otherwise the app gets `account_exists`, the person
    signs in with the password, and the same proof adds the new way in.
15. **Missing keys turn a feature off, not the server** (changes 0014, 0018 and
    0021, which fail at boot). `GET /features` tells the app what to show.
    Merging must not take the API down because an account at Resend isn't made
    yet.

## Left out

Push (0028, 0029), verification and change of email (0015), and unblocking
(0009) stay deferred.

## Consequences

- The Expo app stays in the repository until the owner decides. It sends its
  check-ins to the server so that no false misses are recorded, and shows the
  new pact shapes as the nearest thing it knows. It still draws from the phone's
  own check-ins, and its calls to `/complete` and `/settle` fail quietly.
- Pacts that were active before migration `0003` have their old check-ins on a
  phone only. The first Sweep records those days as missed and tells the Keeper.
