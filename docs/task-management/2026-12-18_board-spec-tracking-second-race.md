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
  `(board.settings['last_tracked'] - 1) < ra.updated_at.to_i` (`app/models/remote_action.rb:106-107`).
- A probe spec (not committed) recorded the order of the writes inside one `b.save`:
  `RemoteAction.create` at `…389.7506`, then `update_setting` with `last_tracked = 389` at `…389.7839`.
  The save queues the action first and tracks the board about 33 ms later, each stamping the clock
  in whole seconds.
- When a second boundary falls between the two writes, `last_tracked` is N+1 and the action's
  `updated_at` is N, so the check is `N < N`, false, and no job is scheduled. The app is right to
  skip (the board was tracked after the action was queued); the example assumed both writes land in
  the same second. Two clock reads, per the Time rule.
- Not reproducible on demand: 8/8 passes alone, 2/2 as the whole file, and the example passed in a
  local run of CI's shard 2 file list. One hit in the last 40 failed CI runs (#1592's).
- History: the check is from `d55bef946` (2023-10-18); the example last changed in 2022.

## Fix

The example's three `RemoteAction.process_all` calls each carry the race. Before each, stamp the
queued action with the second the save stored as `last_tracked` (the value the code under test
reads as its input), which is the same-second case the code must schedule. No clock freeze: the
save creates a user and a board, which the Time rule's `travel_to` warning covers.

## Verification

All local, `TZ=UTC`, under the shared rspec lock.

- Red, then green, at a forced boundary: a throwaway spec (not committed) wrapped
  `Board#update_setting` to add one second to the `last_tracked` it stores, which puts a boundary
  between the two writes every time. The old example body failed with CI's exact error
  (`got: false` at the first `scheduled_for?`); the new body passed; the new body without forcing
  passed.
- Still catches the bug it guards: with `process_action`'s `schedule_once_for(:slow,
  :track_downstream_with_visited)` replaced by `nil` (reverted after), the fixed example failed
  (`got: false`).
- The fixed example passed 5/5 alone, and `spec/models/board_spec.rb` passed whole
  (323 examples, 0 failures, 2 pending).

## Follow-up

PR #1592's rspec failure is this flake. Once this merges, #1592's rspec can be re-run on that basis.
