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

## Check before merge

Run the new wording on two past PRs, and paste the results in the PR:

- #1663: the same-instant collision comes out Low, and the retry claim is dropped.
- #1627 at the commit the Codex connector commented on: the keyboard edit during a slow save
  still blocks.
