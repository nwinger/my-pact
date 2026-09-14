# ADR 0011: Two friend events earn notification rows; discovery is passive refetch with actionable badges, never polling

Date: 2026-09-14
Status: accepted
Extended by ADR-0023: its two friend events join a nine-event, server-written taxonomy; the row shape it left open is stored title/body composed server-side.

## Context

The friends routes write no notification rows and the client fabricates none
(issue #1 chose honest silence, as slice 5 did for proposals), so an incoming
request is discoverable only by opening the Friends tab: the tab-focus
refetch is the whole delivery mechanism, and at launch the Home tab renders
the persisted cache without any refresh at all. The notifications slice needs
to know which friend events earn rows and what freshness the badges promise;
the push slice needs to know which events are worth a push.

## Decision

- **Rows** (written by the notifications slice, inside the friends
  mutations): `friend_request` to the Addressee when a request is sent;
  `friend_accepted` to the Requester when it is accepted. Nothing for
  decline, withdraw, remove, block or unblock — a refusal or a severance is
  never announced (mirroring the invisible proposal decline). Acting on a
  request (accept or decline) marks its `friend_request` row read.
- **Cadence**: every domain graph refreshes on launch (after identity
  adoption), on foreground (`AppState` → `active`; react-native-web maps this
  to `visibilitychange`), on tab focus, and after mutations — the friends
  idiom (ADR-0008) with two more triggers. No polling. Push (a later slice)
  is the only future real-time trigger; until then "they'll see it next time
  they open My Pact" is the exact promise.
- **Badges**: the tab bar shows counts of items *awaiting my answer* —
  Friends = incoming requests, Pacts = incoming Proposals — derived from the
  local cache, so they are true whenever the cache is. The bell badge counts
  unread notification rows only; it never counts requests. The two are
  different facts and coexist once rows exist.

## Considered options

- **Write the two rows in this slice.** Rejected: no reader exists yet, and
  the row shape (stored title/body vs. type + refs) is the notifications
  slice's design; rows written now would be legacy the moment it decides.
- **Poll the graph while the app is open.** Rejected: infrastructure for a
  chat app; a habit app is opened a few times a day and the foreground
  refetch covers exactly those moments.
- **Count requests in the bell badge.** Rejected: fabricates unread
  notifications out of rows that do not exist.

## Consequences

- The push slice inherits the same two events as push-worthy; block, remove,
  unblock and decline never push.
- The launch refetch also fixes the stale Home shelf: a partner's acceptance
  shows on the next launch, not on the next Pacts-tab visit.
