# 2026-12-28: agent rules against fixes for unlikely problems

## Goal
Write Traci's standing review approach into the agent rules, inside Scot's existing limits:
skip fixes for extremely unlikely events, ask before a fix grows, and have the red-team pass
check findings and fixes, not just the code.

## Already in the rules (develop, 2026-12-28), so not duplicated
- No "what if" fixes: `CLAUDE.md` Rule #0 item 17, `AGENTS.md` (Scot, 2026-11-15).
- Rate by likelihood times severity at the current stage: `AGENTS.md`, Code Review Rules.
- Follow-ups go in the PR description: Rule #0 item 16.
- Two review rounds by default; `Current stage:` line; "Drop, don't list".

## Kept within Scot's limits (Traci's decision, 2026-12-28)
- The red-team pass still runs only on the dual-review PRs; this adds what it checks, not where it runs.
- Red-test-first is still required only in Rule #0 item 12's scope; this adds that the red test
  fails through a realistic path where it is required.

## Change
Rule #0 items 16 and 17 and the dual-review bullet in `CLAUDE.md`, mirrored in `AGENTS.md` and
`.github/copilot-instructions.md` (same PR, as `CLAUDE.md` requires).
