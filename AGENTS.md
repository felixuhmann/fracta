# Fracta implementation

Follow the stages and acceptance tests in [ARCHITECTURE.md](ARCHITECTURE.md). Keep pstack development skills out of the Grok agent workspace.

For implementation work, use pstack’s `$poteto-mode` feature or bug-fix playbook. In a fresh checkout, run `sh scripts/setup-pstack.sh` if the skills are missing. If the current session cannot discover them yet, read `.agents/skills/poteto-mode/SKILL.md` and the relevant playbook directly.

Use the repository’s [.agents/pstack-models.md](.agents/pstack-models.md) for every pstack role. Use high reasoning where supported. Inherit the current model for implementation and Arena runners. Use Claude Opus 5.5 for the Arena cross-vendor judge. If the parent is also Claude or Opus 5.5 is unavailable, report that the cross-vendor check could not run.
