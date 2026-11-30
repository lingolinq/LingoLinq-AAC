# Ember post-test pause: 500 ms to 100 ms on the general path

Branch `traci/test/shorter-post-test-pause`. Goal: cut `ember-shard-main` (about 20 minutes) toward 10
minutes. Decision (Traci, 2026-11-30): option 1 below.

## Learnings consulted

- `docs/task-management/2026-10-05_ci-test-stalls.md`, sessions 3 to 6: the pause absorbed module-specific
  leftover work (fixed at source in session 6); removing it entirely hit a CI-only "store instance has
  already been destroyed" failure and the pause was kept. Commit `0fa3c883a` (revert of `07f12d5cc`, the
  attempt at 0 outside persistence-sync): CI failed late assertions in CreateBoardNewComponent,
  contentGrabbers and soundGrabber.
- `.claude/rules/testing-frontend.md` "No new pauses" names this settle as an exemption (updated here).
- Memory: the pause is load-bearing; never pitch removing it as a speed-up.

## Fact sheet

- (a) Where the pause is read, CONFIRMED: `app/frontend/tests/helpers/jasmine.js` test_wrap, the general
  path (`settleMs` before `setTimeout(runCleanup, settleMs)`) and the persistence-sync retry path
  (`settleMs` before `setTimeout(onIdle, settleMs)`; `retryOn` is set for names containing
  `persistence-sync`). Both now call `postTestSettleMs`.
- (b) Values, CONFIRMED: 500 ms when `LingoLinq.sync_testing` is on, else 0. Writers of `sync_testing =
  true`: 17 sites in 7 test files including `tests/helpers/ember_helper.js`; reset to false at cleanup.
- (c) Cross-file claims, CONFIRMED: a late `expect()` is recorded and fails the next test
  (`reportLateAssertions`); a read of a destroyed service through the watched globals fails in
  timing-strict runs, and leftover stubs or DOM fail (`tests/helpers/leak-check.js`); uncaught errors fail.
  NOT covered by any detector (adversarial review, finding 1): leftover work that quietly writes the next
  test's live state, or runs a real implementation after `restoreStubs()`. For those the evidence is only
  the identical per-test results, assertion counts and console output on CI.
  ASSUMED and not load-bearing: the CI-only destroyed-store failure (session 6) has no known cause.

## Evidence

Local, the 1,267 tests of the modules that get the pause, timing-strict, leak check failing, same build:

| Pause | Passed | Skipped | Failed | Time |
|---|---|---|---|---|
| 500 ms | 1,253 | 14 | 0 | 700 s |
| 100 ms (two runs) | 1,253 | 14 | 0 | 239 s, 238 s |
| 0 ms (solo run, reproduced) | 1,247 | 14 | 6 | 122 s |

- The six failures at 0 ms are all persistence-sync, each "global failure: TypeError: Cannot read
  properties of undefined (reading 'settings')" from the persistence store: the issue #589 race. Every
  other module passed at 0. So the detectors do fire on a pause that is too short.
- Assertion counts per test (QUnit testDone total/passed/failed), 500 vs 100 ms: identical locally (4,208
  each) and on CI (main 10,545, pool 5,745), every test.
- CI trial PR #1413 (both paths at 100 ms, DO NOT MERGE): 3 of 3 green. ember-shard-main 15.2, 14.8, 15.1
  min (about 20.4 on develop), ember-shard-pool about 7 (about 9). Per test names and results identical to
  develop's run on the same base.
- Timer probe (temporary): at 500 ms, 3,951 test/source pairs fired 100+ ms after the test body; at 100 ms,
  95 percent still fire, after cleanup (app background timers: capabilities fullscreen, stashes
  persist/flush, check_scanning, prefetch), and about 5 percent no longer fire after their test
  (superseded debounces, chains that stop on teardown).

## Options

1. CHOSEN: general path 100 ms, persistence-sync retry path kept at 500 ms. All of main's saving (the
   general-path pauses are where the time is); the one module with a demonstrated race keeps its margin.
   Cost: about 70 s more in the pool shard than option 2.
2. Both paths 100 ms (what #1413 trialled, green three times). Rejected: at 0 ms the retry path fails, and
   CI's slower runners are where 100 ms has the least margin.
3. Remove the general pause. Rejected: tried and reverted on CI (`0fa3c883a`); 100 ms keeps nearly all the
   saving.

## Test

- `tests/unit/helpers/post-test-settle-test.js` pins the table in `postTestSettleMs`. Red before the change
  (function missing). Mutations that turn it red: retry path to 0; general path back to 500.
- `tests/utils/jasmine_waitsfor-test.js` "post-test settle wiring" (two describes) checks the value each
  call site in test_wrap APPLIED (`postTestSettleTesting.last()`), one pair on the general path and one in a
  describe named for persistence-sync, which runs on the retry path (`jasmine.js` test_wrap name:
  describe names + " - " + it text). Added after adversarial review finding 5: swapping the two call sites'
  `retryPath` left the table test green.

## Status (local verification, 2026-11-30)

- New test: red before the change (function missing, 3 of 3), green after (3 of 3).
- Mutants, each run on its own build: retry path 500 -> 0 fails "the persistence-sync retry path keeps its
  500 ms pause"; general path 100 -> 500 fails "a sync-mode test on the general path pauses 100 ms". Restored
  from a saved copy (byte-identical).
- With the change: the paused-module set plus the new test, 1,270 tests, timing-strict, leak check failing:
  1,256 passed, 14 skipped, 0 failed.
- `npm run lint:js:ci`: no new findings (run without the local dist-test build folder, which CI never has).
- Not yet: CI on this branch (the retry path stays at 500 here, unlike trial #1413).

## Adversarial review (before push, on dc0a788f7): 6 findings, no Critical or High

1. Medium, FIXED: the comment and fact sheet claimed a too-short pause always fails; reworded to what each
   detector covers and what none covers.
2. Low, NOT VERIFIED (not fixed here): leftover work now runs after cleanup with `sync_testing` off, so it takes
   production delays (`persistence.js` sync board step, `stashes.js` push_log retry 10 ms -> 8 s). Not
   observed: console output and assertion counts are identical. Check: diff the timer probe at 500 vs 100 ms
   for timers scheduled after cleanup.
3. Low, FOLLOW-UP (pre-existing): the retry path discards a buffered global failure when the retry passes,
   and CI does not count `[RETRY]` lines. 0 retries in all 8 shard logs. A ci.yml change: its own PR.
4. Low, FIXED: wording said three runs matched assertion counts (one did); the rules example "delay the
   fetch flush by 100 ms" now equalled the pause, changed to 1,500 ms.
5. Low, FIXED: the new test checked the table, not the call sites; wiring self-tests added.
6. Low, OPEN until CI: this exact mix (general 100, retry 500) has not run on CI. Condition: CI green on
   this branch with 0 timing findings and 0 `[RETRY]` lines.
