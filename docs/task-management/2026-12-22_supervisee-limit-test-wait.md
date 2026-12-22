# 2026-12-22: the #1623 supervisee-limit test releases syncs before ten have started

## Problem

Release PR #1635 (develop `f437e7750` into staging): `ember-full-serial` failed one test of 6441, in all three attempts (`[RETRY]` for attempts 1 and 2; `MAX_ATTEMPTS = 3`):
`persistence-sync a supervisor's sync walks the whole caseload - runs at most 10 supervisee syncs at once, and starts
all of them`, `expect(state.max_in_flight).toEqual(10)` got 9 (job 157360570422). It passed on #1623's CI and in the
develop shards.

## Cause (CONFIRMED)

- `tests/helpers/jasmine.js:373-375`: `waitsFor` only stores the condition for the next `runs`; a second `waitsFor`
  before any `runs` replaces the first.
- `tests/utils/persistence-sync-test.js:9675-9677`: `waitsFor(started >= 10)` then `waitsFor(release one held sync per
  poll ...)`, then `runs(...)`. The ten-started wait was dropped, so held syncs were released from the first poll.
- Each supervisee reaches `sync` only after a queued `find_supervisee` lookup and a record step
  (`services/persistence.js:2595-2620`). In a fast run all ten reach `sync` before the first poll (peak 10); in the
  slower full serial run nine had, so one was released first and the peak was 9.
- Learning consulted: `learnings-archive/2026-12.md` "P18 PR B ... the sync test helper's waitsFor/runs": every `runs`
  polls from the moment it is declared, so a sequence must be nested `runs`.

## Fix

Nest the release step and the assertions inside the `runs` that follows the ten-started wait. The assertions are
unchanged; the test now waits for what it says before releasing anything. Traci approved changing the test
(2026-12-22).

## Checks

- Timing mutant (the 10th supervisee's lookup delayed 0.8 s), with a copy of the old flat test: old shape FAILED
  (`max_in_flight` 8), fixed test passed.
- Limit mutant (`SUPERVISEE_SYNC_LIMIT = SUPERVISEE_CAP - 1`): fixed test FAILED (only 9 start, the gate is never met,
  reported as a hang).
- Real code: `--filter "persistence-sync"` 212 tests, 211 pass, 1 skip, 0 fail. eslint on the file: the same 44 findings as on develop, all baselined in `.eslint-todo` above line 9670 (the edit is below them). `lint:js:ci` here: 9 "new" findings, all `lingolinq/no-orphaned-action` in `copy-board.js` and `import-from-json-bundle.js`, files this PR does not touch (the worktree lint plugin reads the main checkout); none in the test file.
- Not run by the author: a limit-too-high mutant; the full serial suite (the PR's CI does not run it; the release PR #1635 does).

## Adversarial review (2026-12-22, PR comment 7938349902)

Ship with fixes; diagnosis and nesting confirmed. F1 (Medium): with one slow child the gate can fire on children 1-9
plus 11, so a limit-11 mutant passed 2 of 2 in the reviewer's build; the stronger, timing-free check (count the
`find_supervisee` jobs queued synchronously, expect 10) is a follow-up draft in the PR. F2 (Low): "both attempts" was
three; corrected here and in the PR. F3 (Low): a gate never met fails as the generic hang plus a stray TypeError; follow-up.
Same root cause, not changed: `tests/utils/video_grabber-test.js:386-387`, `444-445` (draft in the PR).
