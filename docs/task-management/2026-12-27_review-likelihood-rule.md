# Reviews and audits rate by how likely a problem is (2026-12-27)

Branch `claude/project-thread-lcpzbr`, from `develop` at `6742cb401`. Paired with an
ai-company-brain PR that changes the shared review instructions.

## Why

A dual review rated this High: an assistant removes another assistant at the same instant a
manager promotes that person. Scot: one person usually handles an organization's licenses, so two
people acting at the same moment is not a practical concern, and reviewers had no way to know that.

## What was found

- The "how likely times how bad" line was in the ai-company-brain review instructions and the six
  audit agents, but never in `AGENTS.md` here, which is what the Codex GitHub connector reads.
- That line only ruled out a problem with NO path. A rare path still passed.
- "Breaks an existing safeguard" was blocking at every stage, however rare the trigger.
- Nothing told a reviewer how organizations actually work.

## What changes

- `AGENTS.md`: a "How people really use it" list, and a "How likely is it?" section with four
  questions, the cases that can still block, and "Your call" for findings that depend on how
  people behave.
- `CLAUDE.md`, `.github/copilot-instructions.md`, `CONTRIBUTING.md`: one pointer each.
- `/audit-run`: finders are told to read both sections, and the adversary check applies the test.

The audit agent files are not edited: the document register hashes them, so a change there needs a
paired records PR. They get the rule from the `/audit-run` prompt.

## Test results (2026-12-28, Codex `gpt-6.2-sol`, high effort, read-only)

| Check | Result |
|---|---|
| #1663, two full reviews | The same-instant collision came out Low both times; nothing blocked |
| #1663, asked about both claims directly | Collision Low; delayed retry dropped, because nothing in the diff retries it |
| #1627 at `73583baca`, PR notes included, one run | Keyboard edit during a slow save rated High and blocked |
| #1627, task note, learnings file and test file removed | New wording: 0 of 3 runs reported it, 1 raised it as an open question. Old wording: 0 of 3 |
| `/dual-review` second check, three findings | Collision lowered as RARE; keyboard edit stayed High; retry refuted. All as expected |

What this does and doesn't show:

- The new wording stops the over-rated finding, and it did not lower the real one once it was raised.
- It does not help Codex find the #1627 bug. Codex misses it with the old wording too. Three runs
  each are too few to compare the two wordings.
- `/audit-run` with the new instructions has not been run.
