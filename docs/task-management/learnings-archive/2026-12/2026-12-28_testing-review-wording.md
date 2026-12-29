# Testing a change to review instructions: remove the PR's own notes, and run the old wording too

**Keywords:** review prompt, Codex, AGENTS.md, severity, likelihood, test the wording

- A PR's task log often describes the very bug a reviewer is being tested on. With the notes in the
  diff, Codex rated the #1627 keyboard edit High. With them removed, it missed it in 3 of 3 runs.
  Strip notes and tests that describe the bug before counting a catch as a pass.
- Before blaming new wording for a miss, run the old wording on the same diff. Here the old
  wording missed it 3 of 3 times as well.
- Finding a bug and rating it are separate. Test them separately: a full review shows what it
  finds, and handing it a stated claim shows how it rates.

Source: `docs/task-management/2026-12-27_review-likelihood-rule.md`.
