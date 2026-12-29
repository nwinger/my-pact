# ADR 0034: The limit is chosen when the pact is made — days that may be missed, or an amount that is enough

Date: 2026-12-29
Status: accepted
Changes ADR-0006 (one contract), 0013 and 0032 (80 %). Each point below names the one it changes.

## Context

A frequency pact was kept at 80 % of its days, and a goal only at its target.
Nobody saw the 80 % when they made a pact, and nobody could change it. The owner
wants the person to choose it as a word in the sentence: "I can miss 6 days", or
"I need at least 30 km".

## Decision

1. **Two columns, both empty until someone chooses** (changes 0013 and 0032).
   `misses_allowed` for a frequency pact with an end, `goal_enough` for a goal.
   Empty means the old rule: one day in five may be missed, rounded down, which
   is 80 %, and a goal asks for all of it. Older apps send neither, so their
   pacts end as before.
2. **Misses, not days to keep and not a share.** It is what the person reads and
   what the page counts down. 90 % of 30 days needs arithmetic; "3 days" doesn't.
3. **The answer always carries the limit in force**, chosen or not. No app has to
   know the rule of one in five.
4. **No limit without an end.** A pact with no last day never settles, and a
   one-time pact is done or not done. Both fields are `null` there.
5. **A goal runs on past its limit**, to the target or the last day. Being kept
   and being finished are two things.
6. **Ending a goal that has come far enough finishes it** (changes 0006, "a
   mutual pact dies as one contract"). It becomes `completed`, not `cancelled`,
   and the friend's own twin goes on, as when someone reaches the target first.
   Below the limit nothing changes: it is cancelled, and takes the twin along.
7. **Both twins have the same limit.** It is part of what was proposed. If a
   fixed end leaves fewer days than when it was proposed, the number stands, but
   at least one day must be kept.

## Considered options

- **A share the person drags.** Precise for no one: 85 % of 30 days is 25.5.
- **Three choices, like strict, normal and easy.** Quick, but the owner wants the
  exact number.
- **Changing the limit later.** Then it isn't a limit. Not built.

## Consequences

- Migration `0005` goes before the code: every read of a pact asks for the
  columns. It only adds two empty columns, so the old code runs on after it.
- Ending a frequency pact early is still `cancelled`, also when enough days are
  kept already.
- A block or a deleted account still cancels, however far a goal has come.
- The inbox still only counts. For a goal that stopped between the limit and the
  target it adds that this was enough. The app says whether a pact was kept.
