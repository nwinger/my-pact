> **Historical (2026-09-16).** Grilling is closed by ADR-0031 — every slice is
> grilled and integrated. This brief records how the 2026-09-14 sessions were
> run; do not start a new session from it.

# Brief for grill agents (self-answered grilling)

You are running the `grilling` skill on ONE slice prompt from
`docs/grill-prompts.md`, but the repo owner has delegated the *answers* to
you: you play both the interviewer and the owner. Read the skill first:
`/Users/npw/.claude-personal/plugins/cache/claude-plugins-official/mattpocock-skills/1.2.3/skills/productivity/grilling/SKILL.md`

## Ground yourself before round 1
- The slice's prompt block in `docs/grill-prompts.md` and every file/doc it lists.
- `CLAUDE.md`, `CONTEXT.md`, `README.md`, every `docs/adr/*.md`, `docs/backend-setup.md`.
- The "Outcome" paragraphs of completed slices 5 and 10 in `docs/grill-prompts.md`
  (these are binding prior decisions), and any earlier files in `docs/grill-outcomes/`
  named in your task (binding too).
- The actual code. Verify every fact by reading code or docs; use the context7 MCP
  tools for library facts (Better Auth, Expo, Vercel, expo-notifications, etc.).
  Never assume a library default — look it up.

## How to run it
- Work the design tree in rounds exactly as the skill describes: ask the whole
  frontier, number each question, give a recommended answer (➡️). Then, as the
  owner, ANSWER each question in a clearly marked "Owner answers" block, and
  recompute the frontier. Keep going until the frontier is empty. Expect 3–6 rounds.
- Answer as this owner would: a solo developer shipping a small social habit app.
  Established philosophy (from ADRs/outcomes): honest darkness over fabricated
  data; consent before binding another user; proportionate to a seven-endpoint
  app (no infra for problems it doesn't have); hand-rolled zustand sync, no React
  Query (ADR-0008); persist-version wipes over migrations (v4/v5/v6 precedent);
  API-only, fail-fast; domain vocabulary from CONTEXT.md. Push back on the
  prompt's "loose plan" where the code or facts argue against it. Where a
  question is genuinely a coin-flip, pick the simpler option and say so.
- Facts are yours to find (sub-agents/tools); decisions are recorded, not deferred.
  Nothing may be left silently assumed.

## Deliverable
Write ONE file `docs/grill-outcomes/<n>-<slug>.md` with these sections:
1. `## Rounds` — the condensed transcript (questions, recommendations, owner answers).
2. `## Decisions` — numbered list of every settled decision.
3. `## Proposed ADRs` — for each durable decision worth an ADR, the full ADR text
   in the house style (see `docs/adr/0008-*.md`: Title, Date 2026-09-14, Status
   accepted, Context, Decision, optionally Consequences). ALSO write each one as
   `docs/adr/draft-<n>-<slug>.md` (numbers are assigned later by the integrator;
   refer to your own drafts by slug, to existing ADRs by number).
4. `## CONTEXT.md additions` — new/changed glossary entries in CONTEXT.md's style
   (term, definition, _Avoid_). Do NOT edit CONTEXT.md yourself.
5. `## PRD draft` — title + body for a GitHub PRD issue in the style of #10
   (`gh issue view 10`): summary, decisions with ADR refs, implementation spec
   per layer (schema/migration, server routes + tests, client store/screens),
   acceptance criteria, suggested sub-issue split. Do NOT create the issue.
6. `## Outcome paragraph` — ≤250 words, in the exact voice of the slice 5/10
   outcome paragraphs in `docs/grill-prompts.md`, ready to paste.
7. `## Hand-offs` — what later slices inherit (bullets).

## Rules
- Do not edit `docs/grill-prompts.md`, `CONTEXT.md`, existing ADRs, source code,
  or run git commands that change state. Do not create GitHub issues.
- Your final message: a ~200-word summary of the decisions plus the outcome file path.
