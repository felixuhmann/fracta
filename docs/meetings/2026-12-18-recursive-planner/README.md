# Hackathon: how a recursive planner decides when to stop

**18 December 2026 · 12:39–13:15 CET · Vienna**

Felix Uhmann and teammates. Speaker labels changed during the session, so later design decisions are attributed to the group.

Imported from the Notion meeting page and the Wispr Flow recording on 18 December 2026.

| File | Contents |
| --- | --- |
| [README.md](README.md) | Meeting summary (Notion) |
| [actions.md](actions.md) | Actions by owner (Notion) |
| [cleaned-transcript.md](cleaned-transcript.md) | Condensed, paraphrased transcript (Notion) |
| [wispr-summary.md](wispr-summary.md) | Auto-generated summary (Wispr Flow) |
| [transcript.md](transcript.md) | Full verbatim transcript (Wispr Flow) |

## What the team agreed

**Stop splitting a task when one agent can finish it in one session.** The planner starts with a goal, identifies the components and breaks each one down as far as needed. Branches need not be equally deep.

**Check the plans before going deeper.** After each split, an independent reviewer checks that sibling plans fit together. A separate grading decision determines whether a task is small enough. This catches incompatible assumptions before they spread down the tree.

**Give each agent only the context it needs.** The parent defines the boundary, required inputs and their sources. Independent branches can run in parallel; dependent work needs a handoff.

## Where the design is still open

The group favored sending a failed task back to its parent for revision. If two branches conflict, their nearest common parent could intervene, but the team did not settle that rule. A final review to combine outputs and a way to ask for progress were ideas, not agreed prototype requirements.

## Prototype and submission

The team favored starting with a prototype. The rocket example illustrates a broad goal, not a fixed deliverable. The Grok Build SDK was a candidate, not a confirmed choice. Participants reported $30 in credits per person and a 30% weighting for agent capability. The stated submission options were a working live demo or a pitch video of up to two minutes. The team leaned toward a demo.

- [ ] **Team · unassigned:** Choose the first example, define how the grader will judge it and split the prototype work. The group stopped before assigning it (transcript §§5–6; steps inferred).
