# Fracta

Give Fracta a goal. It grows a tree of tasks until each leaf fits one agent session, checks that the pieces agree, then puts the results together.

![Fracta splits a goal into tasks, reviews each split, runs independent tasks in parallel and sends failures back to the parent for revision.](docs/images/fracta.svg)

**Status** · Architecture draft for the Vienna Grok Build Hackathon. No runnable application yet.

[Architecture and demo plan](ARCHITECTURE.md) · [Meeting and Grok SDK review](docs/plan-review.md)

## Developing with Codex

Run `sh scripts/setup-pstack.sh` once per checkout to install [pstack](https://github.com/backnotprop/pstack) locally. The [project settings](.agents/pstack-models.md) use the active model with high reasoning and Claude Opus 5.5 for Arena cross-vendor judging.

Start a Codex turn with a specific task, for example `$poteto-mode Implement stage 1 of ARCHITECTURE.md and verify the worker file round trip.`
