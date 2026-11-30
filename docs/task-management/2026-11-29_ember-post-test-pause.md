# Ember post-test pause: 500 ms to 100 ms on the general path

Branch `traci/test/shorter-post-test-pause`. Goal: cut `ember-shard-main` (about 20 minutes) toward 10
minutes. Decision (Traci, 2026-11-29): option 1 below.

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
  true`: 17 sites in 7 test files including `tests/helpers/ember_helper.js` before this PR, plus the wiring
  self-test's one; reset to false on every path (`jasmine.js` general cleanup, timeout path, retry path;
  `ember_helper.js`). Sync mode is also turned on by module or test name (`ember_helper.js` syncModules).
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

- `tests/unit/helpers/post-test-settle-test.js` (plain QUnit):
  - pins the table in `postTestSettleMs` (red before the change: function missing; mutations retry 500 -> 0
    and general 100 -> 500 each turn it red);
  - checks that `applyPostTestSettle`, which both call sites use, schedules exactly the pause it records,
    with an injected timer, and runs the cleanup at once when there is no pause.
- `tests/utils/jasmine_waitsfor-test.js` "post-test settle wiring, general path": a Jasmine-style pair. The
  first spec turns sync mode on; the second checks what the harness applied after it, including the first
  spec's full name, so a filter, QUnit reorder or retry that splits the pair fails with that message.
- The retry path's call site has no self-test of its own (second full-PR review): routing a self-test
  through the retry path put a retry-path module in ember-shard-main for the first time, where retries
  discard failures, and it passed even without its first spec. A swap of the two call sites is still
  caught by the general pair (the general path would get 500). Left uncaught: the retry call site
  wrongly passing the general path's argument, which would run persistence-sync at 100 ms (green in the
  trial); CI timing shows it (persistence-sync 121 s at 500 ms, 53 s at 100 ms).

## Status (local verification, 2026-11-29)

- New test: red before the change (function missing, 3 of 3), green after (3 of 3).
- Mutants, each run on its own build: retry path 500 -> 0 fails "the persistence-sync retry path keeps its
  500 ms pause"; general path 100 -> 500 fails "a sync-mode test on the general path pauses 100 ms". Restored
  from a saved copy (byte-identical).
- With the change: the paused-module set plus the new test, 1,270 tests, timing-strict, leak check failing:
  1,256 passed, 14 skipped, 0 failed.
- `npm run lint:js:ci`: no new findings (run without the local dist-test build folder, which CI never has).
- After the first review's fixes (13b2d3ec2): the then wiring self-tests and the table test, 7 of 7; the
  paused set with a broader filter, 1,371 tests, 1,356 passed, 15 skipped, 0 failed; swapping the two call
  sites turned both wiring tests red; lint clean after rewording a comment the qunit lint rule flagged.
- CI on 13b2d3ec2 (run 46351385170, this exact configuration): green. ember-shard-main 15.2 min (3,303
  passed, 30 skipped, 0 failed), pool 7.7 min; 0 `[RETRY]` lines; 0 timing-finding annotations; the only
  `[queued-fetch]` lines are the three waitForQueuedStoreFetches self-tests. Per-test results identical to
  trial run 46342788988 apart from the 7 new tests.
- After the full-PR review's fixes (local, each mutant on its own build, restored from a saved copy):
  unit and wiring tests 7 of 7; the paused set plus them, 1,274 tests, 1,260 passed, 14 skipped, 0 failed.
  Mutants, each red: A, the general pause removed at scheduling (`next()` regardless of ms), fails
  "applyPostTestSettle schedules exactly the pause it records" (before, all 7 tests stayed green on it);
  B, the general call site passing `retryPath: true`, and C, the two call sites swapped, each fail the
  wiring pair. `npm run lint:js:ci`: no new findings.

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

## Full-PR review (Traci asked for it; on 13b2d3ec2): senior-dev and adversarial passes

Senior-dev: REVIEWED=PR lingolinq/LingoLinq-AAC#1420 at 13b2d3ec2be47fb441cad181a4a017ddb64d24a8.
Approve with comments. Adversarial: 6 Low. No Critical, High or Medium from either.

- FIXED: the recorder stored the computed pause, not the scheduled one. `applyPostTestSettle` now decides,
  records and schedules in one place; both call sites use it (same line count, so the line-anchored ESLint
  rows are unchanged); a QUnit test checks it schedules what it records.
- FIXED: the retry-path wiring pair passed without its first spec (its name turns sync mode on; its own
  retry read its first attempt) and put a retry-path module in ember-shard-main. Removed; see "Test".
- FIXED: the pairing is checked by name, so a filter, reorder or retry fails clearly; the second spec also
  checks sync mode was turned off.
- FIXED: comments said a late expect() catches leftover work; mostly it lands in the next Jasmine-style
  test and counts as that test's own assertion. Reworded, with the per-test comparison named as the real
  guard. "Some leftover work no longer runs at all" added to what the change can hide.
- FIXED: wording about which tests get 100 ms (by full test name; itAsync tests get none); dates (this log
  was dated 2026-11-30 from CI's UTC timestamps; the decision and work are 2026-11-29 local); the Status
  section; the writer count.
- NOT FIXED (follow-up, with the first review's finding 3): count `[RETRY]` lines in CI.
- NOT FIXED (cosmetic): QUnit's reorder can keep the pair red in a reused browser tab after one failure;
  with the name check the message says why. Long lines in the rules file are pre-existing style.

## Not covered (consolidated)

- Leftover work that quietly writes the next test's live state, or runs after restoreStubs(): no detector.
- Leftover work that no longer runs at all before the run ends (about 5 percent of the probe's pairs): a
  regression that made one throw used to fail CI and now cannot.
- Leftover work that outlives the pause runs inside the next Jasmine-style test, where a late expect()
  counts as that test's own (Traci chose option A, 2026-11-29: documented, detectors not built).

## Option A follow-ups (Traci, 2026-11-29): items 4, 5 and 6 in this PR

- Item 5, FIXED: the path is decided once. `isRetryPath(name)` (test_wrap's `retryOn`) is passed as
  `retryPath` at both call sites, so no hand-written value can disagree with the path that runs. A plain
  QUnit test pins `isRetryPath`; the mutant (always false) turns it red. Best practice applied: one source
  of truth for the decision instead of a self-test per call site.
- Item 6, FIXED (report, not fail): `scripts/ci-late-work-summary.sh`, which the Ember shard and full serial
  jobs already call, raises every `[RETRY]` line as a warning annotation and lists each retried attempt with
  the failure it discarded in the job summary. Still report-only (exit 0): the retry exists to absorb the
  #589 race, so failing on it would defeat it; switching to fail is one line. Pinned by
  `scripts/tests/ci-late-work-summary-test.sh` in codex-review-tests (removing the reporting fails 4 cases).
- Item 4, CHECKED (local): a probe tagged every timer with the test that started its chain and logged any
  timer of 1,000 ms or more scheduled by an earlier test's leftover work while sync mode was off. The paused
  modules (1,267 tests) gave 0 records at 500 ms, 100 ms and 0 ms. A positive control (a test whose leftover
  work schedules a 2 s timer during a following non-sync test) gave exactly that one record, so the probe
  sees what it looks for. Leftover work that lands in the next sync-mode test runs with that test's short
  delays, which is not the concern. Local only: CI is slower.
- Verification of 5 and 6: unit and wiring tests 8 of 8; the paused set, 1,275 tests, 1,261 passed,
  14 skipped, 0 failed; `npm run lint:js:ci` no new findings; both script tests pass.
