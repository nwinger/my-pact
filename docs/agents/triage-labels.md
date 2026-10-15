# Triage Labels

The skills speak in terms of five canonical triage roles. This file maps those roles to the actual label strings used in this repo's issue tracker.

| Label in mattpocock/skills | Label in our tracker | Meaning                                  |
| -------------------------- | -------------------- | ---------------------------------------- |
| `needs-triage`             | `needs-triage`       | Maintainer needs to evaluate this issue  |
| `needs-info`               | `needs-info`         | Waiting on reporter for more information |
| `ready-for-agent`          | `ready-for-agent`    | Fully specified, ready for an AFK agent  |
| `ready-for-human`          | `ready-for-human`    | Requires human implementation            |
| `wontfix`                  | `wontfix`            | Will not be actioned                     |

When a skill mentions a role (e.g. "apply the AFK-ready triage label"), use the corresponding label string from this table.

Edit the right-hand column to match whatever vocabulary you actually use.

`ready-for-agent`, `ready-for-human` and `wontfix` exist in the repo; `/triage` creates `needs-triage` and `needs-info` on first use, or run `gh label create <name>` up front.

## Repo-specific addition (outside the five roles)

| Label      | Meaning                                                                                                                                                                                              |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `deferred` | Fully specified (PRD + ADRs) but not scheduled — ADR-0031 names the trigger that re-opens it. Carries neither `ready-for-agent` nor `ready-for-human`; restore the right one when the trigger fires. |

`/triage` never applies `deferred` on its own; it is set by hand, and an agent scanning for work must skip it.
