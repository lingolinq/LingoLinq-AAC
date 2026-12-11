---
name: steward
description: House rules for /ship, /steward and PR Steward watches in LingoLinq-AAC
user-invocable: false
disable-model-invocation: true
---

# Watch rules for LingoLinq-AAC

`/ship`, `/steward` and PR Steward read this file during a watch
(https://code.claude.com/docs/en/ship-command, "Save instructions for watches in a
repository"). `CLAUDE.md` and `AGENTS.md` still apply in full; these rules add to them.

- **Never edit, skip or delete a test to make a check pass.** A failing test, lint rule or
  check is the finding: report the test name and the verified reason it fails, and wait.
  The full list of what counts (weakened assertions, `skip`/`pending`, lint baselines, CI
  conditions, re-running a flake until it goes green) is the "Never edit a test to make a
  check pass" rule in `AGENTS.md`.
- **Sort review comments with the two-bucket rule** in the `## Code Review Rules` section of
  `AGENTS.md`:
  - Fix-before-merge findings: fix them now, on this branch.
  - Follow-ups: do not fix them in this PR. Add them to the PR body as issue drafts, in the
    form that section describes (one line each, a full draft only where it allows).
  - Cosmetic nits that change no behaviour and that no app user sees: drop them.
- **Run the verify commands already named in `AGENTS.md`** ("Before a PR") for what the
  change touches: `bundle exec rspec` for backend changes, `cd app/frontend && ember test`
  for frontend changes, `scripts/regenerate-register.sh --check` for compliance paths, and
  the `.claude/skills/pr-preflight/SKILL.md` checklist.
- **Stop and ask** before pushing a change under a data-bearing path (fixtures, factories,
  seeds, cassettes, migrations, `db/language/`, `lib/tasks/`; see
  `.claude/rules/data-bearing-paths.md`), and whenever the `data-bearing-paths` check or its
  content scan flags something. Never add the `synthetic-data` label.
- **No em dashes** in anything you write: commits, PR text, comments, docs.
- **Never merge, approve or enable auto-merge** on any pull request.
