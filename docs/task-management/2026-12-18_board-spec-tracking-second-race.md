# 2026-12-18: board_spec downstream-tracking example fails at a second boundary

Branch: `traci/test/board-spec-tracking-second-race`

## Problem

`spec/models/board_spec.rb` "Board post processing should schedule downstream tracking only if
specified" failed once in CI on PR #1592 (rspec-shard-2, run 50375644040), a frontend-only PR:

```
expect(Worker.scheduled_for?(:slow, Board, 'perform_action', {... 'track_downstream_with_visited' ...})).to eq(true)
  expected: true
       got: false
```

## Learnings consulted

- `LEARNINGS.md`: "Two clock reads are a flake, and there is no Timecop here" and
  "`Worker.scheduled?` flakes repo-wide off BoyBand's 30-second `sizeof/<queue>` cache".
- `.claude/rules/testing.md`, "Time".

## Diagnosis (verified)

- The sizeof cache is not the cause: `spec/spec_helper.rb` deletes `sizeof/*` before each example,
  and nothing in this example fills a queue.
- `RemoteAction#process_action` schedules the job only when
  `(board.settings['last_tracked'] - 1) < ra.updated_at.to_i` (`app/models/remote_action.rb:109-110`).
- A probe spec (not committed) recorded the order of the writes inside a new board's first save:
  `RemoteAction.create` at `…389.7506`, then `update_setting` with `last_tracked = 389` at `…389.7839`.
  The save queues the action, and the button-set build that runs after commit stores `last_tracked`
  about 33 ms later; the app reads the clock for each, in whole seconds.
- When a second boundary falls between the two writes, `last_tracked` is N+1 and the action's
  `updated_at` is N, so the check is `N < N`, false, and no job is scheduled. The app is right to
  skip (the board was tracked after the action was queued); the example assumed both writes land in
  the same second.
- The race comes from #1544 (`8b7b478f0`, 2026-12-12). Before it, the missing-buttonset build ran
  inline in `post_process`, before `schedule_downstream_checks`, so `last_tracked` was stored before
  the action was queued and the example could not fail. #1544 moved the build after commit
  (`app/models/board.rb:68`, `build_missing_buttonset`), after the action is queued.
- Only the example's first `process_all` races. A probe showed the later saves (3 and 4) leave
  `last_tracked` at save 1's second while their actions are stamped later, so those checks are
  deterministic.

## Fix

Before the first `RemoteAction.process_all` only, stamp the queued action with the second the save
stored as `last_tracked` (the value the code under test reads as its input), the same-second case
the code must schedule. The two later `process_all` calls are unchanged, so they still check the
guard against the real stamps. No clock freeze: the save creates a user and a board, which the Time
rule's `travel_to` warning covers.

## Verification

All local, `TZ=UTC`, under the shared rspec lock.

- Real boundary: a throwaway spec (not committed) wrapped `Board#update_setting` to sleep into the
  next second before storing `last_tracked`. The old example body failed with CI's error
  (`got: false` at the first `scheduled_for?`); the new body passed, forced and unforced.
- Mutants, each reverted after: `last_tracked` stored as `Time.now.to_i + 3600` failed the fixed
  example at step 3 (the step-3 assertion at `f3e53a907`); stored in milliseconds failed at step 3; the guard's
  `schedule_once_for` replaced by `nil` failed at step 1.
- The fixed example passed 5/5 alone, and `spec/models/board_spec.rb` passed whole
  (323 examples, 0 failures, 2 pending).

## Review

Adversarial review on PR #1594 (first version stamped all three steps). It found that stamping
steps 3 and 4, which never race, let wrong `last_tracked` values pass (the +3600 s and millisecond
mutants above), and that the cause is #1544. Both were checked and fixed: only step 1 is stamped now.

## Round 2 review (head `f3e53a907`)

- The PR conflicted with develop (#1593 appended to the same learnings file), so the step-1-only
  version had never run in CI. Develop merged in, both entries kept.
- Stamping step 1 had stopped that step checking the action's own stamp: a mutant stamping the first
  action 2 s early passed. Added, before the stamp, `expect(last_tracked - queued_at).to be_between(0, 1)`:
  the save stores `last_tracked` after queuing the action, at most a second later.
- Verified old body (develop) against new body, each mutant reverted after:

  | Case | develop body | new body |
  |---|---|---|
  | natural timing | pass | pass |
  | real second boundary (sleep into the next second before storing `last_tracked`) | FAIL | pass |
  | action stamped 2 s early | FAIL | FAIL |
  | action stamped 1 s late | pass | FAIL |
  | `last_tracked` +1 s, +1 hour, or in milliseconds | FAIL | FAIL |
  | guard's `schedule_once_for` replaced by `nil` | FAIL | FAIL |

- The example passed 20/20 alone; `board_spec`, `remote_action_spec` and `upstream_downstream_spec`
  passed together (377 examples, 0 failures, 3 pending).
- Approval: Traci approved changing this test's input on 2026-12-18 (Rule #0.14); the specification
  it encodes changed with #1544.

## Round 3 review (head `67ac58f74`)

- The `be_between(0, 1)` check compared two clock reads with 1 s of slack: with the after-commit build
  delayed 1.3 s it failed correct code, and an action stamped 1 s early on the first save passed
  (a gap of 1 is in range). It also tied the example to #1544's write order, and a missing
  `last_tracked` raised `NoMethodError`.
- Replaced with an ordering check, `expect(queued_at).to be >= board.created_at.to_i` (the same save
  inserts the board before it queues the action), and the stamp runs only when `last_tracked` is
  stored. No time tolerance and no dependence on when the build runs.
- Verified develop's body against the new body with each mutant as a stub in a throwaway spec (no app
  file edited), 3 full runs, identical every run:

  | Case | develop body | new body |
  |---|---|---|
  | natural timing | pass | pass |
  | real second boundary before `last_tracked` is stored | FAIL | pass |
  | after-commit build delayed 1.3 s | FAIL | pass |
  | build skipped (`last_tracked` never stored) | pass | pass |
  | first action stamped 1 s or 2 s early | FAIL | FAIL |
  | every action stamped 1 s early | FAIL | FAIL |
  | every action stamped 1 s late | pass | pass |
  | `last_tracked` +1 s, +1 hour, or in milliseconds | FAIL | FAIL |
  | guard's `schedule_once_for` returns `nil` | FAIL | FAIL |

  The new body now fails exactly the mutants develop's body fails; it differs only on correct-code
  timing (a boundary, a slow build). `last_tracked` mutants fail it at step 3, since step 1 is stamped;
  the reviewer measured `last_tracked` +1 s caught there about 95% of the time (when save 3 lands in
  the same second as save 1's build). Stopped after this round: no fourth adversarial pass (Traci,
  2026-12-18).
- The example passed 20/20 alone; `board_spec`, `remote_action_spec` and `upstream_downstream_spec`
  passed together (377 examples, 0 failures, 3 pending).

## Review from the Levels session (head `f3e53a907`)

Five findings; four were already handled by later commits (CI on the new head, the Rule 0.14 approval,
the ordering check). New:

- #1592 merged on 2026-12-19 as `2c71c17f5`, so there is nothing to re-run (Follow-up below).
- Pre-existing gap: nothing tested the guard's skip branch (`remote_action.rb:109-110`); a guard that
  always schedules passed every example. Added a final step: save again, stamp the queued action one
  second before the stored `last_tracked`, process, and expect `scheduled_for?` to be false. It first
  checks the save queued exactly one action and that `last_tracked` is stored, so it cannot pass on
  nothing.
- Verified, each mutant reverted after: the guard always scheduling and a looser `<=` guard now fail at
  the new step (both passed before); the guard never scheduling and a stricter guard still fail at step 1.
  Sanity: stamping the skip step at `last_tracked` itself (which must schedule) fails the new step.
  The example passed 20/20 alone; `board_spec`, `remote_action_spec` and `upstream_downstream_spec`
  passed together (377 examples, 0 failures, 3 pending).

## Skip-step review (head `a4a36f4a6`)

Verdict ship. The skip step cannot pass with the guard broken (a guard that always schedules, a `<=`
guard, wider slack, or comparing against the wrong timestamp all fail it; only an artificial `!=` guard
survives), and it passed 280 runs under forced boundaries and a slow build. One Low: it needs step 1's
build to store `last_tracked`, so a skipped build now fails the example, which left step 1's
`if last_tracked` tolerance dead and made the PR table's "build skipped: pass" row false.

Chose to keep the requirement (Traci, 2026-12-18): step 1 now expects `last_tracked` to be an Integer
and always stamps; the comment says the example fails by design if the build moves out of the save.
Verified develop's body against the new body, 2 full runs, identical each run:

| Case | develop body | new body |
|---|---|---|
| natural timing | pass | pass |
| real second boundary before `last_tracked` is stored | FAIL | pass |
| after-commit build delayed 1.3 s | FAIL | pass |
| build skipped (`last_tracked` never stored) | pass | FAIL at step 1, by design |
| first action, or every action, stamped 1 s early | FAIL | FAIL |
| every action stamped 1 s late | pass | pass |
| `last_tracked` +1 s or +1 hour | FAIL | FAIL |
| guard stub copying the real guard (control) | pass | pass |
| guard always schedules, or loosened to `<=` | pass | FAIL (skip step) |
| guard never schedules, or stricter | FAIL | FAIL |

The example passed 20/20 alone; `board_spec`, `remote_action_spec` and `upstream_downstream_spec`
passed together (377 examples, 0 failures, 3 pending).

## Follow-up

Nothing to re-run for #1592: it merged on 2026-12-19 as `2c71c17f5`. Its old failed job (run
50375644040) must not be re-run in any case, since a GitHub re-run reuses that run's commit.
