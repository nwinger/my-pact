# ADR 0031: The backend stays; the ledger → cron → notifications chain ships next; every other grilled slice is accepted but deferred; grilling is closed

Date: 2026-09-16
Status: accepted
Changed by ADR-0032: the three slices, password reset, deletion and Apple/Google sign-in shipped together for the native apps.

## Context

On 2026-09-14 the eight remaining slices were grilled in one pass and
integrated the same day: twenty-two ADRs (0009–0030), thirty-five issues
(#14–#48), and a glossary that now names every concept the finished product
would hold. Two days later the owner asked whether this had gone too far —
and whether the app needs a backend at all, or could "do all the work from
the app itself".

Two facts answer the second question. My Pact is social: a Keeper on another
phone must see the Creator's seals and misses, accept a Proposal, receive a
request, hear of a breach. None of that can be computed on one device, so
the product spec called for a backend from day one (ADR-0001), and the
original README described the client as "a fully interactive mock data
layer; the API/backend described in the product spec plugs in behind the
zustand store". The backend was never optional; it only felt optional while
the app ran on seeded local data (ADR-0004 removed that illusion).

The first question has a real answer too. Twenty-two accepted ADRs read as a
backlog, and several of them decide infrastructure for problems a two-user
app does not have: an Apple token exchange before social sign-in exists,
per-user rate limits, account anonymization, session-owned push tokens.
Meanwhile the app is still half local: seals live on the Creator's device,
misses are recorded by `src/lib/engine.ts` only when the Creator happens to
open the app, and every inbox row is minted by the client. Three slices
close that gap; the other five make a finished product safer, prettier and
louder.

## Decision

1. **The backend stays as ADR-0001 built it** — Hono + Drizzle/Supabase +
   Better Auth, deployed as one Vercel Function. The one credible thinner
   alternative, the client talking to Supabase directly (row-level-security
   policies for authorization, `pg_cron` or Edge Functions for the Sweep),
   is still a backend: it moves auth, authorization and the accountability
   rules into SQL policies and a second runtime, and discards working,
   tested routes for auth, friends and pacts for no product gain. Rejected.

2. **Build order.** Exactly three slices are scheduled, in dependency
   order, because together they turn the half-local app into the working
   social loop:

   | Order | Slice | PRD | Sub-issues | What it closes |
   | --- | --- | --- | --- | --- |
   | 1 | 6 — the Ledger | #18 | #19 → #20 → #21 | seals and misses become server rows the Keeper can read; `/complete` and `/settle` retire |
   | 2 | 7 — the Cron | #32 | #33 → #34 | the Sweep runs for every Creator whether or not they open the app; `engine.ts` retires |
   | 3 | 8 — Notifications | #35 | #36 → #37 → #38 | the inbox becomes server-written events; Keepers hear of misses, settlements, namings and voidings |

   Plus one slice-4 sub-issue, **#17** (launch/foreground refetch of both
   graphs, actionable tab badges): slice 8's client assumes its triggers, it
   changes no server code, and it is the discovery cadence ADR-0011
   promises. ADR-0011, 0012, 0013, 0021, 0022, 0023 and 0024 are the
   decisions these slices implement; nothing about them changes.

3. **Deferred, not withdrawn.** ADR-0009, 0010, 0014–0020 and 0025–0030
   stay `accepted`: they are the answers we will build when their question
   arrives, and nothing built in the meantime may contradict them. Their
   issues carry the repo-specific `deferred` label and lose
   `ready-for-agent` / `ready-for-human`, so the actionable pool is exactly
   the chain above. Each deferred slice has a trigger; when it fires the PRD
   is re-grounded against the code (the 2026-07-09 precedent), re-labeled,
   and built — not re-grilled.

   | Slice | Issues | Trigger |
   | --- | --- | --- |
   | 1 — auth hardening (codes, the verification gate, deletion, 90-day sessions, limiters) | #22, #23, #24, #25 | before the first beta with anyone outside the owner's circle, or the first real password-reset request — whichever comes first |
   | 2 — Google / Apple sign-in | #26, #28, #29, #30, #31 | after slice 1, before store submission (guideline 4.8 binds Google to Apple only once Google is offered) |
   | 3 — profile & settings | #39, #40, #41, #42 | a real user hits one of its gaps (a lost save, a wrong tint, change-email — which rides on slice 1's codes); otherwise bundled with slice 1 |
   | 4 remainder — block authorship and unblock, block from the friend row, honest duplicate copy | #14, #15, #16 | with slice 1: the `DELETE`-erases-a-block hole and unblock matter only once strangers can meet |
   | 9 — push | #43, #44, #45, #46, #47, #48 | slice 8 is live and Keepers ask to hear of misses without opening the app; needs the owner provisioning in #46 and a dev build |

   If two triggers fire together, slice 1 goes first — slices 2, 3 and the
   slice-4 remainder each lean on it.

4. **One exception.** #27 (delete the social sign-in stub) stays
   `ready-for-agent`. It removes a lie — buttons whose handler throws 501 —
   under ADR-0004's no-masked-frontier rule, and adds no mechanism.

5. **Grilling is closed.** All ten slices are grilled; no further grill
   sessions are run for these slices, and a deferred slice is not re-grilled
   when its trigger fires. From here, decisions come from building; a
   decision is recorded as an ADR only when it is durable and would
   otherwise be re-litigated (ADR-0008 is the bar).

## Considered options

- **Withdraw the deferred ADRs and close their issues.** Rejected: the
  decisions are sound and were reached against the code; closing them
  throws away the spec and re-decides it later at a higher price. The
  problem was scheduling, not content.
- **Keep all thirty-five issues `ready-for-agent` and trust the dependency
  notes.** Rejected: whoever scans that label — the owner or an agent — sees
  a thirty-five-issue backlog, and the label stops meaning "pick this up".
- **GitHub milestones instead of a label.** Rejected as a second mechanism:
  the label speaks the triage vocabulary the skills already use
  (`docs/agents/triage-labels.md`).
- **Re-platform onto client-direct Supabase.** Rejected above.

## Consequences

- Each deferred ADR carries a one-line "Deferred by ADR-0031" note under its
  Status line (the "Extended by" precedent of ADR-0011); nothing else in
  them changes. The `deferred` label's description names this ADR.
- Migration numbers quoted in deferred issues (#15's "migration `0003`",
  the "after slice 4's `0003`" in #22 and #39) are indicative: a migration
  takes whatever number is next when it lands. Slice 8's enum migration
  takes the next free number now.
- #37 (slice 8's writers) lands without #15: `/unblock` does not exist yet,
  so there is nothing to keep silent, and its `users.test.ts` / #25
  criterion is moot until deletion lands. A comment on #37 records this.
- `docs/grill-prompts.md` (usage notes and a build-status line per slice),
  the two briefs in `docs/grill-outcomes/`, README "Backend status",
  CLAUDE.md, `docs/backend-setup.md` "Not wired yet" and
  `docs/agents/triage-labels.md` all say the same thing as this ADR.
- The prompts and outcome transcripts stay as history. The next spec work is
  the re-grounding note on a deferred PRD when its trigger fires — nothing
  before that.
