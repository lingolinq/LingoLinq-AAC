# 2026-12-22: the #1623 supervisee-limit test releases syncs before ten have started

## Problem

Release PR #1635 (develop `f437e7750` into staging): `ember-full-serial` failed one test of 6441, both attempts:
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

See the PR.
