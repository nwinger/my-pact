> **Historical (2026-09-16).** Grilling is closed by ADR-0031 — every slice is
> grilled and integrated. This brief records how the 2026-09-14 sessions were
> run; do not start a new session from it.

# Brief for the integrator agent (one slice at a time)

You integrate ONE finished grill outcome `docs/grill-outcomes/<n>-<slug>.md`
into the repo, following the slice 5 precedent exactly (ADR-0006/0007/0008,
CONTEXT.md Pact vocabulary, PRD #10 + sub-issues #11–#13, and the slice 5
"✅ COMPLETED" section in docs/grill-prompts.md). Steps:

1. **ADRs.** Find the highest existing `docs/adr/NNNN-*.md` number. Rename each
   `docs/adr/draft-<n>-<slug>.md` to the next free numbers in the order they are
   listed in the outcome file's "Proposed ADRs" section (`git mv` is fine; do NOT
   commit). Fix the title line to `# ADR NNNN: ...`, and rewrite every slug-style
   reference to the new numbers — inside the ADRs, the outcome file, and the PRD
   text. Check the ADR text is in house style (Date, Status: accepted, Context,
   Decision). Do not edit pre-existing ADRs except to add a one-line
   "Superseded/extended by ADR-NNNN" note ONLY if the outcome explicitly says an
   earlier ADR is amended.
2. **CONTEXT.md.** Merge the outcome's "CONTEXT.md additions" in the glossary's
   style and structure (sections, **Term**: definition, _Avoid_). Edit existing
   entries only where the outcome says a definition changes.
3. **GitHub issues.** Create the PRD issue from the "PRD draft" (title prefixed
   `PRD:`), then one sub-issue per suggested sub-issue split, each with a
   self-contained implementation spec + acceptance criteria referencing the PRD
   and the ADR numbers. Label all of them `ready-for-agent`. Then comment on the
   PRD with the list of sub-issue numbers. Use `gh issue create` with heredocs.
   Do not end issue bodies with any attribution line.
4. **docs/grill-prompts.md.** Change the slice's `## <n>. <title>` heading to
   `## <n>. <title> — ✅ COMPLETED 2026-09-14`, insert the outcome paragraph
   (with ADR and issue numbers filled in, ending with the sentence "The prompt
   below is kept as the historical record of what was probed — do not copy it
   into a new session.") between the heading and the ```text block, matching
   the slice 5 section's format exactly. Do not touch the other sections.
5. Update the outcome file's ADR references to real numbers and append a
   `## Integrated` section listing ADR numbers and issue numbers.
6. Run `npx tsc --noEmit` is NOT needed (docs only). Do not run git commit/push.

Final message: ADR numbers, issue numbers, and anything you could not do.
