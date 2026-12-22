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
  `persistence-sync`). Both now call `applyPostTestSettle`, which calls `postTestSettleMs`.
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
  caught by the general pair (the general path would get 500). Since item 5 below, both call sites pass
  test_wrap's own `retryOn`, so a hand-written value at one call site can no longer disagree with the path.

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
- Leftover work after cleanup runs with `sync_testing` off and can take production delays: NOT VERIFIED.
  The item 4 probe could not see the case that matters (see item 4 below).

## Option A follow-ups (Traci, 2026-11-29): items 4, 5 and 6 in this PR

- Item 5, FIXED: the path is decided once. `isRetryPath(name)` (test_wrap's `retryOn`) is passed as
  `retryPath` at both call sites, so no hand-written value can disagree with the path that runs. A plain
  QUnit test pins `isRetryPath`; the mutant (always false) turns it red. Best practice applied: one source
  of truth for the decision instead of a self-test per call site.
- Item 6, FIXED. First as report only, then, after the adversarial review of d7b8769e8 showed report only
  left the gap open (a retry that discards a real failure still turns every required check green, and no
  process reads the warning), as a gate:
  - `scripts/ci-late-work-summary.sh` (report only, called by the Ember shard and full serial jobs): any
    `[RETRY]` raises ONE warning annotation per job with the count (fixed text, never log text), and every
    retried attempt is listed in the job summary with the failures it discarded.
  - `scripts/ci-retry-gate.sh` (new, same two jobs): a retry that discarded a `global failure:` (an error
    QUnit reported as an uncaught error or unhandled rejection, whichever test caused it) fails the job. A
    retry that discarded only failed assertions, or followed a pure hang, stays a warning. Evidence that this
    turns nothing red today: 0 `[RETRY]` lines in 39 distinct Ember CI jobs I re-checked on 2026-11-30 (38
    shard jobs, 1 full serial run). (A reviewer cited 33 and then 49 jobs; I could not reproduce those counts.)
  - `tests/helpers/jasmine.js`: a HUNG attempt now logs the failures it discards (it printed only "hung", so
    the likeliest cross-test case reached CI with no error text).
  - Tests: `scripts/tests/ci-late-work-summary-test.sh` and `scripts/tests/ci-retry-gate-test.sh`, both in
    codex-review-tests. They pin that no log text reaches stdout (a message carrying `::add-mask::` and
    `::error::`), that an escaped quote parses, and the 50-line cap note. Mutants: the gate never failing,
    flagging every retry, or putting log text in the annotation each fail tests; removing the summary's
    retry block fails 5 cases.
- Item 4, NOT VERIFIED. A probe tagged timer callbacks with the test that started the chain and logged any
  timer of 1,000 ms or more scheduled by an earlier test's leftover work while sync mode was off. The paused
  modules gave 0 records at 500, 100 and 0 ms, and a positive control (timer then timer) recorded its one.
  The adversarial review of d7b8769e8 showed why that proves little:
  - ownership was carried only through timer callbacks, not through promise continuations (RSVP runs
    through `_backburner.schedule`, which was not wrapped; native promises neither). A simulation of the
    probe's own code recorded timer-then-timer but not timer-then-promise-then-timer, and the named
    production delays (`utils/persistence.js` `check_again` 5 s, `refresh_data_urls` 2 s) sit behind
    promise callbacks;
  - the 1,000 ms threshold skipped sub-second production delays (`sync_test_delay` 500 ms, sync board
    steps 50 to 75 ms);
  - the filtered run had no boundary where a paused module is followed by an unpaused one; CI's real order
    has many in both shards (the count depends on how a paused module is defined: a reviewer counted 26,
    my heuristic 50).
  A trustworthy check needs ownership carried across promises (wrap `_backburner.schedule` and native
  promise reactions), a threshold of 100 ms or less, CI's test order, and a promise-shaped positive
  control. Not done in this PR.
- Verification of 5 and 6: unit and wiring tests 8 of 8; the paused set, 1,275 tests, 1,261 passed,
  14 skipped, 0 failed; `npm run lint:js:ci` no new findings; both script tests pass.

## The retry gate: decision, and the review of the fixes (fe490dac3)

- Decision (Traci, 2026-11-30): a retry that discarded a global failure fails the Ember job, INCLUDING a
  recurrence of the #589 race when it throws (its error is a global failure, "reading 'settings'"). The type
  of error decides, not who caused it: a retry that discarded only failed assertions (including a late
  expect() from an earlier test), or followed a pure hang, stays a warning. Options she was
  given: this; warn only; fail except the known #589 message (rejected as brittle).
- Trigger (CLAUDE.md "Adding process"): the adversarial review of d7b8769e8, which showed a retry that
  discards a real failure left every required check green while nothing read the warning. Related to the
  issue #589 race the retry path exists for.
- Adversarial review of fe490dac3: 5 findings, no Critical or High.
  - Medium, FIXED: four places said the retry "still absorbs #589"; the gate fails the #589 shape when it
    throws. Corrected after the decision above (ci.yml, the gate's header and annotation, the testing rules,
    this log).
  - Low, FIXED: in full serial (and a shard), a gate-only failure also raised the "Timing finding" banner,
    whose regex always matches the leak-check helper's own test names. The banner now also requires a
    failed test (`^not ok`). It is an annotation; the job's result is unchanged.
  - Low, FIXED: nothing checked the gate's wiring. `scripts/tests/ci-retry-gate-test.sh` now reads ci.yml:
    two calls, each `|| status=1`, each reaching `exit "$status"` in its step. Mutants (`|| true` at the
    shard call; the full-serial call removed) fail it.
  - Low, NOT FIXED at the time (fixed in the final review below): no frontend test pins the `[RETRY]` message format in tests/helpers/jasmine.js; a change
    to it could stop the gate matching. The QUnit prefix itself was confirmed (qunit.js: lowercase
    "global failure: ").
  - Low, WATCH ITEM: the 100 ms pause and the gate have not run in full-serial order (PRs to develop never
    run it). The first run is the next release PR to staging, where `ember-full-serial` is required: if the
    gate fires there, diagnose the discarded global failure before re-running.

## Focused adversarial review of 65b7a92cb: 4 Low, each reproduced by me before fixing

- FIXED: the wiring check passed with the gate call commented out (reproduced). It now reads ci.yml as YAML:
  one uncommented call per Ember job ending `|| status=1`, no status reset or `exit 0` after it, the step
  ending `exit "$status"`, and no continue-on-error on the job or step. Mutants, each with valid YAML, each
  red: commented out, `true ||` prefix, `|| true`, `status=0` after, `exit 0` after, step continue-on-error,
  job continue-on-error. (A first mutant run was invalid: my mutation list used `|` as a separator and split
  the `||` in the lines, producing broken YAML; redone with the mutations defined in Python.)
- FIXED: the docs described the gate by who caused the error; it decides by error type (QUnit's
  `global failure: ` prefix). A late expect() from an earlier test counts as the current test's assertion
  (`jasmine.js` expect checks only `!assert`), so a retry absorbs it with a warning: the documented gap.
- FIXED: the shard comment said only a hang stays a warning.
- FIXED, BUT THE FIX WAS BROKEN (see the final review below): the "Timing finding" banner's regex matched three passing leak-check helper
  test names printed in every main-shard and full-serial run, so any ordinary failure raised it. It now
  matches only non-result lines. Simulated on real full-serial result lines: passing quiet, an ordinary
  failure quiet (was a banner), a queued-fetch failure still a banner.
- Numbers I had copied from reviewers without checking are replaced by what I verified (39 jobs; the
  boundary count is definition-dependent).

## Final complete review of #1420 at 83a8c50d7 (Traci asked for it): senior-dev and adversarial passes

Senior-dev: REVIEWED=PR lingolinq/LingoLinq-AAC#1420 at 83a8c50d7cb1ef876d4aa6bfae36772b68ac8e80
Earlier senior-dev passes, verbatim: REVIEWED=PR lingolinq/LingoLinq-AAC#1420 at 13b2d3ec2be47fb441cad181a4a017ddb64d24a8
and REVIEWED=range 0e55269caa5cbbe33c79cb40f7374aaa751effaf (0e55269caa5cbbe33c79cb40f7374aaa751effaf) ... d7b8769e8 (d7b8769e813f13e51e36b9ef50f3f44555d58ac8) in /home/tracid/LingoLinq-AAC-settle

Every finding below was checked by me before acting (file:line, a log, or a reproduction).

- REAL, my regression, FIXED: the banner condition I wrote in 83a8c50d7 (`grep -v ... | grep -q ...`) runs under
  `shell: bash`, which GitHub runs as `bash -eo pipefail`. `grep -q` stops at the first match, the first grep
  dies writing to the closed pipe, the pipeline fails, and the banner is suppressed exactly when it should fire.
  Reproduced on a 13 MB log with the finding at the start. My earlier simulation put the finding at the last
  test, the one position where the bug cannot show, so the earlier "FIXED" was wrong. Now one `awk` process reads
  the whole log (`ci.yml`, both blocks).
- REAL, FIXED: the structural wiring check missed realistic edits (gate moved above the test run, another log
  name, `; status=$?`, a bare `exit`, an `if false` wrap, a subshell). New `scripts/tests/ci-ember-run-blocks-test.sh`
  runs the REAL shard and full serial run blocks from ci.yml under `bash -eo pipefail` against canned logs, with
  only `npx ember test` replaced. The pipe banner was caught only once the canned log carried enough console
  lines after the finding (with result lines only, the first grep wrote almost nothing and the pipe never broke):
  more than about 64 KiB is needed; a real full serial run has about 140 KB of non-result lines (860 KB in all);
  the test pads with about 13 MB. The YAML check in ci-retry-gate-test.sh still checks the call structure.
- REAL, FIXED: no test pinned the `[RETRY]` format the gate parses. `retryMessage` in jasmine.js builds both lines
  (call sites keep their line counts); post-test-settle-test.js pins exact strings; ci-retry-gate-test.sh uses the
  same strings as fixtures.
- NOT REAL (I accepted it from the senior pass without checking, then fixed it; reverted): "backticks in log
  text could close the summary's code block". A CommonMark closing fence is a line of only backticks, and every
  listed line starts with `[RETRY]` or a count. Rendered with markdown-it: one code block, no link, bold or HTML.
  The `tr` and its two tests are removed; replacing backticks only changed what readers see.
- REAL (low), FIXED: the gate had no 50-line cap test.
- TRUE, BEING CHECKED: the 100 ms pause had never run in full serial order (staging's required ember-full-serial).
  Traci chose a throwaway trial: draft PR #1434 (branch traci/test/full-serial-pause-trial at 83a8c50d7) into
  staging.
- NOT REAL: "no senior-dev review has seen the gate" (the final senior pass above covered 83a8c50d7).
- NOT REAL: hung attempts carry stale or missing failures (`attempt(n)` resets `buffered`; QUnit's global
  failures go to the same overridden `pushResult`, qunit.js:4387-4391).
- NOT REAL (the reviewers disagreed; resolved by reading the code): "RSVP rejections skip the gate". Our
  `start()` installs ember-qunit's adapter (ember-qunit/dist/index.js:107, :180), which does not override
  `exception`, so the base `exception(error) { throw error; }` (ember-testing/lib/adapters/adapter.js:44) throws
  out of the run loop and QUnit records it as a global failure. The QUnit adapter that records a plain assertion
  is not the one installed. Not verified by a run.
- security-scan red on every PR to develop: websocket-driver 0.8.2, GHSA-pf93-24xc-xgxc, not this PR's defect;
  PR #1432 bumps it. #1420 cannot merge until security-scan passes; never with `--admin`.

## Focused adversarial review of e939d5402: 1 Medium, 4 Low, each checked by me

- REAL (Medium), FIXED: the run-block test always ran the blocks under `bash -eo pipefail`. Removing `shell: bash`
  from an Ember test step makes GitHub run it as `bash -e`, and then `npx ember test ... | tee ember-test.log ||
  status=$?` takes tee's status: reproduced with the real shard block, a failing test exits 1 under
  `bash -eo pipefail` but 0 under `bash -e` and `sh -e`. Every required Ember check would have gone green on failing
  tests, with both guards passing. Now the run-block test runs each block in the shell its step declares, and the
  YAML check requires `shell: bash` and no step-level `if:` on both test steps. Sixteen mutants, each with valid
  YAML, each caught by one of the two tests: the earlier ten, `shell: bash` removed (shard, full serial), `shell: sh`,
  a step `if: ${{ false }}`, the banner's leak-check wording dropped, and its exclusion narrowed to `ok` lines
  (that last one needed a new case: a failing test whose name has the banner's phrase raises no banner).
- REAL (Low), FIXED: the backtick premise (see above); the "13 MB as in a full run" claim; the YAML-check
  sentence; the extraction comment; `CI_YML` is resolved before the cd; the work directory comes from `mktemp`
  (a `$RANDOM` collision could make `ln -s` write a `scripts/scripts` link into the checkout).
- NOT FIXED, recorded: no test drives the `retryMessage` call sites in jasmine.js (the function is pinned; a wrong
  argument at a call site would go unnoticed). Driving them needs a self-test that forces a real retry on the retry
  path, which was rejected earlier for putting a retry-path module in ember-shard-main.
- A correction of my own: the ember-shard-main log I read for 83a8c50d7 was a 212-byte error page ("egress over
  the account limit"), not a log, so my "0 retries, 0 gate errors, 0 banners" for it was not evidence. Re-fetched
  (670 KB): 3,334 tests, 3,304 passed, 30 skipped, 0 failed, 0 retries, 0 gate errors, 0 banners.

## Full serial trial (Traci's choice): PR #1434, DO NOT MERGE

Draft PR #1434 from traci/test/full-serial-pause-trial (83a8c50d7) into staging, CI run 46442857338:
`ember-full-serial` green, 5,163 tests, 5,121 passed, 37 skipped, 0 failed, 0 `[RETRY]` lines, 0 timing findings,
22.6 min (log 1.08 MB). `ember-shard-main` 15.2 min, pool 7.7 min, `rspec-full` 16.7 min. The 100 ms pause now has one
green run in full serial order.

## Scope widened (Traci, 2026-11-30): #1420 merges only once ember-shard-main is about 10 min

The PR's purpose is the 10-minute goal, so the remaining speed work lands on this branch.

## 2a: rendering-test setup waits out app-boot timers

Fact sheet:
- (a) Where the wait is read: ember-qunit `setupRenderingTest` = `setupTest` then a `beforeEach` returning
  `setupRenderingContext(this)` (node_modules/ember-qunit/dist/index.js:50-59), which renders and awaits `settled()`
  (node_modules/@ember/test-helpers/.../setup-rendering-context.js:241-243). `settled()` waits until no run-loop timer
  is pending. CONFIRMED.
- (b) What is pending at setup (probe `?teardownprobe=1`, worktree LingoLinq-AAC-2s-probe, 3 two-factor-settings
  tests, setup 2,029 to 2,090 ms, body 8 to 12 ms): app-state `setup` domain sync 500 ms (app/services/app-state.js:263);
  `session.restore` -> `invalidate` -> `stashes.flush`: `flush_db_id` backstop 500 ms (stashes.js:331-333) and the flush
  backstop 1,500 ms (stashes.js:241-243); `check_scanning` 1 s from the `monitor_scanning` observer (app-state.js:2040),
  whose callback schedules `retry_images` 1 s (app-state.js:2085). The 2 s scanning chain is the critical path. CONFIRMED.
- (c) Side effect a test may rely on: `check_scanning`'s delayed half resets the shared `buttonTracker` flags
  (app-state.js:2079-2091), clearing what an earlier test left. Cancelling the timers would drop that. CONFIRMED by
  reading; the tests that mention `check_scanning` (focus-words-article50, highlight) only describe it in comments.

Options (Traci chose A, 2026-11-30): A, run the boot timers early in the test helper; B, cancel them and copy the
buttonTracker reset by hand (every missed effect becomes a cross-test leak); C, app-side changes (rejected: production
timing for scanning users must not change; cancelling only the stash backstop saves nothing here since the 2 s chain
dominates).

Fix: `tests/helpers/boot-timers.js` `runBootTimersNow`, between `setupTest` and `setupRenderingContext` in
`tests/helpers/index.js`. It moves the earliest pending timer due within 2.5 s to now, lets backburner run it, yields a
macrotask, and repeats (at most 25 steps). Pending timers run in their order; a timer one of them schedules is due on
the compressed clock, so it can run ahead of an older one (retry_images now runs before the flush backstop;
independent). It throws if backburner's private timer list changes shape (corrected after the review below).

Test: `tests/unit/helpers/boot-timers-test.js`. Red before the fix (setup 2,079 ms against a 1,000 ms limit); the
buttonTracker-reset test passes before and after. Mutations that must turn it red: drop the hook (setup slow); cancel
instead of run (reset test fails).

Local results (2026-11-30, filtered runs, timingStrict=1):
- With the fix: two-factor-settings tests 2,029 to 2,090 ms -> 62 to 81 ms. In a 103-test sample
  (boot timers, two-factor-settings, create-board-new, boards on this device, highlight, focus-words) tests over 1 s
  went from 35 (hook dropped) to 5; the 5 left (create-board-new language picker about 3.1 s, boards on this device
  offline heading about 2.1 s, and the new test below) are not setup waits.
- Falsification 1 (hook dropped): the timing test fails, setup 2,036 ms. Falsification 2 (`_backburner.cancelTimers()` instead of running them): the reset test fails
  ("scanning_enabled was reset"); the timing test passes (376 ms). Both mutants restored from copies.
- The test's first version timed leftovers from earlier tests too (2,041 ms after `user/board-detail prediction hold`,
  82 ms alone); it now awaits `settled()` before starting the clock.
- CI trial: draft PR #1438 (`traci/test/boot-timers-trial`, DO NOT MERGE; Traci's choice) to list every exposed leak.
- EXPOSED, pre-existing: `Unit | Component | create-board-new steppers: rows and columns stepped with +/- survive typing
  labels` leaves a real `/api/v1/search/symbols` request in flight (create-board-new.js run_batch -> persistence.ajax,
  no stub). Its callback reads a destroyed app's `persistence`/`stashes` (request_token). Reproduced with only the two
  steppers tests before the new test: the leak check fails the new test. With the hook dropped, the same order shows no
  leak: the next rendering test's 2 s boot wait let the request return after the new app replaced the globals. So the
  fix can expose late reads that the 2 s wait used to hide, in any rendering test that follows a leaky one. The full
  list needs a CI run (the full suite is never run locally).

CI trial #1438 (3ea1d4820, 2026-11-30): all Ember jobs green; 0 `not ok`, 0 `[RETRY]`, no late reads (every
"leak check" line in the logs is a test name or the workflow script). `ember-shard-main` job 12 min 58 s (was about
15.5), test time 11.4 min (was about 14); `ember-shard-pool` job 5 min 17 s (was about 7.8), test time 3.8 min.
The new test passed on CI. In CI's order the steppers leak never lands in a rendering test. It is still a real leak that a reordering (for
example moving modules into the pool) could land, so it needs fixing at its source. First attempt FAILED and was
reverted: assigning a stub to `persistence.ajax` in a beforeEach and assigning the original back in an afterEach
(1) left an own property on the singleton, which the leak check reports as a stub left behind (the method is
inherited; restoring must delete the own property, as tests/helpers/jasmine.js restoreStubs does), and (2) did not
stop the leak: likely (NOT verified then) the 700 ms debounced lookup fires after the
afterEach restore. Stopped there (Rule #0.13,
two self-inflicted errors close together: the first version of the boot-timers test timed earlier tests' leftovers).
Left on main: 192 tests at 1.4 s or more, 7.6 min (largest modules: tours tour offer 12, tours communicator welcome 12,
adapter board find 10, persistence sync startup check_for_needs_sync guards 10, set-home modes 10).

Steppers leak, second attempt (fresh look, 2026-11-30). Fact sheet:
- (a) Where the request starts: typing labels fires the `parsed_labels.[]` observers, which debounce
  `_lookup_label_colors` (450 ms, create-board-new.js:1497) and `_lookup_label_images` (700 ms, :1565). Both return at
  once on a destroyed component (:1506, :1577). CONFIRMED.
- (b) When it fires: this module uses the project `setupTest`, which passes `waitForSettled: false`
  (tests/helpers/index.js:114 at ea402c1b9; :112 when written), so `teardownContext` destroys the owner and does not wait for `settled()` at all
  (teardown-context.js:19-31). A debounce still pending at test end fires later, during whatever test runs next.
  (Corrected after the review below: the first version said it fired during teardown's settled().)
  The steppers test builds its component with `factoryFor().create()` and never destroys it, so the guard passes and
  the lookup sends real requests. CONFIRMED by reading; the run below is the check.
- (c) Why the first attempt failed: its afterEach restored `persistence.ajax` BEFORE teardown, so the debounce that
  fired later, in the next test, used the real ajax; and assigning the inherited method back left an own property.
  Consistent with (b).
Fix: destroy the components the test created in an afterEach registered after `setupTest` (QUnit runs module
afterEach hooks in reverse, so it runs before teardown), as create-board-new-image-drop-test.js:32 does. No stub, no
assertion change. Falsification: the same order without the fix is the reproduction above.
Result (local, timingStrict=1): `create-board-new steppers|boot timers run early` 4/4 pass, and
`create-board-new|boot timers run early` 26/26 pass, with no leak-check finding; the same orders without the fix
failed (3/4 and 25/26 pass). Open lead, not investigated: the first test after these unit tests still waits about
1.5 s in its own leading `settled()` (excluded from the timing check by design; also present with the hook dropped).
If that is a per-module leftover it may be worth time on main; check it in 2b.

Traci chose: run the boot timers early in unit tests too, then a CI trial (2026-11-30). Fix: the project `setupTest`
runs `runBootTimersNow` after `primeAllServices` (boot work hits the primed services, as when it fired during the
body); the 9 files on ember-qunit's own `setupTest` opt in with `setupBootTimersEarly(hooks)` right after it.
Test: two unit modules in `tests/unit/helpers/boot-timers-test.js` (project setupTest; ember-qunit setupTest plus the
opt-in): `settled()` in the body under 1,000 ms, and the buttonTracker reset done before the body.
Local, timingStrict=1 (boot timers, adapter board find, set-home modes, persistence sync startup, sync_send_utterance,
tours, sentence bar, application controller, user/edit two-factor, word_suggestions limit, board/index quiet,
confirm-board, record location): 136/136 pass, no leak finding. Comparable tests: 220.7 s on CI (#1438), 72.2 s
locally (the filters differ slightly: 150 vs 132 tests matched). Still about 2.1 s: set-home modes (10) and
sync_send_utterance (10), a different wait, next.
Falsification (both unit hooks disabled, one build): the four new unit tests fail (settled() 2,054 ms and 3,541 ms; the
reset not yet run before the body); the rendering tests stay green. Restored from copies.
Set-home modes and sync_send_utterance (probe, 2s-probe build, setup+1000 ms): the module's own beforeEach sets
`currentUser`, which fires app-state `speak_mode_handlers` and schedules `check_scanning` again (several times); the
body's settled() then waits its 1 s + 1 s chain. Scheduled after boot, so the boot-timer step cannot reach it. A
per-module fix needs care: check_scanning's callback closes an open modal (app-state.js check_scanning), and set-home
modes asserts on modal.open. Not changed yet.

## Adversarial review of 6e6231a41..9de10cab8 (2026-11-30): 1 Medium, 6 Low, none blocking; each checked by me

- Medium, full-serial order never run with the change (#1438 ran only the shards). Accepted: run one ember-full-serial
  trial at the final head before merge, compare `not ok`, `[owner-gone]` and `LEAK-CHECK` counts with #1434.
- Low, "keeps their order" false for chained timers: CONFIRMED (backburner.js `_later` sets executeAt = now + wait at
  :819). Comment and log reworded.
- Low, shape guard too weak: CONFIRMED. `timerList` now also checks whole entries, numeric due time and id, sorted.
- Low, steppers comment and log described teardown waiting for settled(): CONFIRMED (index.js:112 then, :114 at ea402c1b9; waitForSettled:
  false). Corrected; the fix is unaffected (destroy sets isDestroying; create-board-new.js:1506, :1577).
- Low, citations taken from the probe worktree's modified stashes.js: CONFIRMED; now :241-243 and :331-333; dwell
  reset is :2091.
- Low, the boot-timers test absorbs its predecessor's leftovers and never restored the flags: CONFIRMED. Flags are now
  saved and restored (armBeforeBoot); the header says a leak-check failure there usually belongs to the test before.
- Low, late work may now land in later tests' bodies (two new console lines in the #1438 pool, no failures): checked
  against #1420's own runs at 6e6231a41 (jobs 141956200028 pool, 141956200038 main). Main: identical (12
  `[owner-gone]`, 3 "would have redirected off the page", the test-mode guard in session.js reload). Pool: 1 -> 2
  `[owner-gone]`, 0 -> 1 redirect. 0 "failed to flush stash" in every log, so the early-fired flush backstop never
  resolved a flush early. A real but small shift of a kind main already shows on the baseline, handled by the
  existing guards; no fix. Recheck the counts in the final trials.
Local check of the review fixes: 90/90 pass (boot timers, create-board-new, two-factor-settings, adapter board find,
tours), timingStrict=1.
- Its warning on 0b940b65d (not in its range): in unit tests no settled() follows the helper, so a timer the helper
  leaves (due beyond 2.5 s, or after 25 steps) is not waited for; it fires later, as all unit-test timers did before.

CI trial #1438 at 0b940b65d (unit tests too): green, 0 `not ok`, 0 `[RETRY]`, 0 "failed to flush"; main `[owner-gone]`
12 and redirect 3 (unchanged), pool `[owner-gone]` 4 (was 2). Main job 12 min 00 s (was 12:58), test time 10.4 min
(was 11.4); pool job 5 min 29 s, test time 4.3 min (was 3.8). Slow tests on main 192 -> 66 (7.6 -> 3.7 min), but
previously-fast tests got slower: jasmine-style (`describe`/`it`, which go through the project setupTest from
tests/helpers/jasmine.js describe) median 63 -> 150 ms on main (+2.2 min), pool +0.7 min; QUnit unit 20 -> 43 ms
(+0.3 min). The jasmine-style tests that were slow saved 0.0 min: they rarely wait for settled(), so they paid about
90 ms each to run timers that used to leak. Fix: project setupTest option `bootTimersEarly` (default true);
jasmine describe passes false (jasmine.js line edited in place; line count unchanged, .eslint-todo anchors kept).
CI lint gate (`npm run lint:js:ci`, build output moved aside): new=0.

CI trial #1438 at ea402c1b9 (jasmine opt-out): green, 0 `not ok`, 0 `[RETRY]`, 0 "failed to flush"; main `[owner-gone]`
12, redirect 3; pool `[owner-gone]` 2, redirect 0. Main job 9 min 26 s, test time 8.1 min (attempt 1, job
142101036011); pool job 5 min 25 s, test time 3.8 min. Main re-run for a second timing sample (attempt 1 was green;
the re-run was not to get a pass); the pool re-run request was refused (403).

## Adversarial review of 9de10cab8..ea402c1b9 (2026-11-30): 1 Medium, 3 Low, none blocking; each checked by me

- Medium, `runBootTimersNow` ran whatever timer was first in backburner's global list, so an EARLIER test's leftover
  timers were drained in the next test's setup, against live services where no detector looks: CONFIRMED (it took
  `timers[0]`; in CI the first `Unit | Adapter | goal` tests after a jasmine block took 123 to 126 ms, steady 43).
  Fixed: the id the next timer will get is read in `QUnit.testStart` (before the test's hooks; backburner numbers
  timers with a counter, `_later` returns it), and only this test's timers are advanced. Pin: one test leaves a 300 ms
  timer, the next asserts it has not run by its body; RED before the fix (the earlier timer had run), green after.
- Low, after a jasmine module the 25 steps went to its leftovers, so the next test's own boot timers were not run
  early: CONFIRMED (first `ai-disclosure consent markup` test 2,169 ms after `WhichHomeController`, 175 for the rest;
  232 ms at 0b940b65d). The scoping fix stops the helper spending steps on them. A rendering test right after a
  jasmine test still waits for those leftovers in setupRenderingContext's settled(), as before this work (locally
  1,650 ms).
- Low, comments claimed more than the code: CONFIRMED and reworded (boot-timers.js header and HORIZON comment;
  index.js priming comment: unit-test boot work used to fire during the body or not at all; boot-timers-test.js:
  ember-qunit's setupTest does not prime). Stale citation index.js:112 -> :114 noted above.
- Low, nothing tests the jasmine opt-out: CONFIRMED. Pin: `tests/unit/helpers/boot-timers-jasmine-test.js`: a
  global testStart sets the buttonTracker flags before that test's hooks boot the app (testDone puts them back); the
  body asserts check_scanning's reset has NOT run yet. Green as is; RED with jasmine's `bootTimersEarly: false`
  removed (one mutant build). The first version of this pin (count this test's pending timers) passed on the mutant
  too, so it was replaced, and its helper export removed. An extra module testing `setupTest(hooks, {bootTimersEarly:
  false})` directly was dropped: `ember/no-restricted-resolver-tests` forbids an object last argument in test files,
  and hiding it in a variable would only get past the rule. Removing the `if (bootTimersEarly)` guard also turns the
  jasmine pin red (same effect).
Local after the fixes, timingStrict=1: 213/213 (boot-timer pins, slow modules, ai-disclosure, adapter goal,
create-board-new, two-factor-settings, WhichHome, stashes). Open from both reviews: one ember-full-serial trial at the
final head.

CI: main re-run at ea402c1b9 (attempt 2, job 142108949996): green, 9 min 36 s, test time 8.16 min. Trial #1438 at
5e347d199 (only this test's timers): green; 0 `not ok`, 0 `[RETRY]`, 0 `[late-read]`, 0 "failed to flush". Main job
9 min 40 s, test time 8.22 min; pool job 4 min 35 s, test time 3.56 min. Guard counts equal #1420's own run at
6e6231a41: main `[owner-gone]` 12, redirect 3; pool `[owner-gone]` 1, redirect 0. Three main samples under 10 min
(9:26, 9:36, 9:40; was about 15.5). Before merge: one ember-full-serial trial at the final head (both reviews).

## Senior-dev /review-pr of the boot-timer commits (2026-11-30): Approve with comments

`REVIEWED=range 6e6231a41 (6e6231a41923228ac1b0b4050641d4f537362d47) ... 87828e1ea (87828e1ead55aec42132443b1e6860e44d9c80bd) in /home/tracid/LingoLinq-AAC-2b`
(PII preflight exit 0). No Critical, High or Medium. Low: the 9 ember-qunit-setupTest modules now run boot work live
on unprimed services (documented; no CI change seen); one 188-character comment line in boot-timers.js; the
earlier-timer pin depends on QUnit keeping the module's order (fails loudly if reordered); setupRenderingTest ignores a
bootTimersEarly option; testStart callbacks are never removed (name-guarded). Written by the same agent that wrote the
code, so a self-review: its value is checklist coverage, not independence.
Verified against the repo afterwards (the review itself read only the diff): none is a defect. (1) true and harmless:
the domain sync copies window.domain_settings, no network (app-state.js:252-259); check_scanning's delayed half
resets flags (app-state.js:2040-2091); CI unchanged. (2) true, cosmetic: .eslintrc.js has no max-len. (3) QUnit
reorder defaults on and is not disabled, but only reorders tests that failed earlier in the same browser session;
testem starts a fresh browser per run, and a reorder fails loudly. (4) no caller passes options to
setupRenderingTest. (5) QUnit offers no way to remove a callback; name-guarded.

Full-serial trial #1439 (87828e1ea into staging, DO NOT MERGE, closed): `ember-full-serial` green (job 142141609313),
5,132 passed, 37 skipped, 0 failed; 13 min 48 s, test time 12.3 min (#1434 at 83a8c50d7: 22.6 min, 21.0 min). 0 `not
ok`, 0 `[RETRY]`, 0 LEAK-CHECK, 0 `[late-read]`, 0 "failed to flush"; `[owner-gone]` 13, redirect 3 and the two
"Timing finding" matches (workflow text) all equal #1434's run. This closes both reviews' condition.

## Integrity before merge (Traci, 2026-11-30): measure the costs #1420 itself carries

Traci: the speed goal does not count if test integrity is compromised. Three of #1420's "Not covered" items are costs
of the speed change itself: (1) leftover work's late `expect()` lands in the next test; (2) some leftover work never
runs before the run ends; (3) leftover work after cleanup may take production delays (never verified). Merge held
until they are measured and, where real, fixed at the source.

Probe (`tests/helpers/late-work-probe.js`, trial branch `traci/test/late-work-probe`, never merged; draft #1440):
- Ownership tagged at registration and carried across native timers, backburner (later, debounce, throttle,
  schedule, scheduleOnce) and RSVP and native promise reactions. Reports: LATE-SCHED (delay >= 50 ms scheduled by
  an earlier test's work while sync_testing is off), LATE-ASSERT, pending timers (>= 50 ms) never run.
- Self-checking controls (`late-work-probe control`): timer -> native promise -> 500 ms timer; timer -> RSVP -> 300 ms
  later; a late assertion. Test C fails if any is not charged to test A.
- Three wrong turns, each found locally before CI: (a) a QUnit.done summary is dropped by testem (output after the
  last test is lost): findings now print when first seen plus a cumulative summary every 200 tests; (b) the next
  test's boot was charged to the previous test, because QUnit and @ember/test-helpers start the next test from a
  continuation registered while the previous one ran: a late callback whose own frame (directly inside the probe's
  wrapper) is in test-support.js or auto-import-tests.js (QUnit, via webpack eval) is harness, not leftover work;
  (c) the probe's own wrappers sat between, so its bookkeeping moved into the tag wrapper (bind for target+method).
- Local (controls, stashes, app_state; 215 tests, 0 failed): controls detected; harness noise gone; one genuine
  finding: `app_state: speak_mode_handlers - should trigger an init vocalization if specified` leaves a 500 ms
  `send` timer that runs with sync mode off during `app_state: global_transition ...`.

CI, probe with #1420 (#1440 at b75684472) vs BASELINE develop eeb84453a with the same probe (#1442 at c1c58a6ec),
summaries at 3,200 (main) and 1,800 (pool) tests; controls passed in both; both main shards fail only
`videoGrabber ... should fail creating a video if the confirmation step fails` (global failure: an expected rejection
seen as unhandled once the probe wraps promise reactions; passes in every run without the probe, including #1420's
own CI at 4f4961c1f): a probe artifact.
- Item 1 (late assertion in a later test): 0 in both, both shards. Not a problem.
- Item 3 (leftover work schedules a delay >= 50 ms with sync mode off): baseline main 464 / pool 267; with #1420 572
  / 259. Almost all is `sync.message` (utils/sync.js:307-317: sends a partner message 10 times, 500 ms apart: the first send and 9 re-sends; corrected after review, the first version said "re-sends 10 times"),
  started by `sync.end_follows` when speak mode ends (app-state.js:3311). PRE-EXISTING: identical per module in both
  runs; #1420 moves some of it (+85 into jasmine `app_state`, +18 `frame_listener`). The pool's `create-board-new
  steppers` 8,000 ms ajax (18 in baseline) is gone with #1420: the steppers fix confirmed in CI order.
- Item 2 (leftover work never runs): NOT MEASURED. The probe's numbers are a mid-run snapshot (testem drops output
  after the last test), so "pending" means not yet due. Pool identical; main 63 -> 184 is short boot timers in flight
  at the snapshot (faster tests). A true end-of-run read needs a probe test that runs last.

## sync.message re-sends leak into later tests (fixed here; Traci 2026-11-30: fold into #1420)

Fact sheet:
- (a) Where read: `sync.end_follows` (utils/sync.js) calls `sync.message`, which sends now and re-sends 9 times
  through an untracked `setTimeout(send, 500)`; leaving speak mode calls `end_follows` (services/app-state.js:3311);
  the remote-model component and controller call `sync.message` too. CONFIRMED.
- (b) Shapes: each re-send calls `sync.send`, a no-op unless `sync.con` has a subscription for the user; when a later
  test sets one up, the earlier test's re-send goes out on it. `sync.send` also reads the app state
  (`sync.same_user`). CONFIRMED by reading.
- (c) No test references `sync.message` or `end_follows` (grep), so none relies on the re-sends. Global
  `QUnit.hooks.afterEach` already runs after every test (tests/test-helper.js, leak-check.js). CONFIRMED.
Candidates: A (chosen) `sync.message` keeps its pending timer in `sync.pending_message_timers`;
`sync.cancel_pending_messages()` clears them; a global afterEach in tests/test-helper.js runs it. Production never
calls it. C (rejected): stop the loop when the app is destroyed; `sync.get_app_state()` returns whichever app is
live, in the next test a new one, so it would not stop. sync.js edit is line-neutral above the 7 `.eslint-todo`
rows (lines 135 and 549 to 1041; corrected after review, the first version said 549 to 1041); the new code is at the end of the file. CI lint gate: new=0.
Test: `tests/unit/utils/sync-message-resend-test.js` (test 1 sends through a fake `sync.con`; test 2 waits 700 ms
and asserts nothing more arrived). RED before the fix (2 sends). First version was a plain QUnit module and read the
previous test's destroyed appState through `sync.same_user` (leak check, in a run with other modules); now uses
setupTest. Green; falsified (afterEach call disabled, one build): test 2 red. Sample (modules that leave speak mode,
`^sync`, `^app_state`, frame_listener, remote model): 282 passed, 1 skipped, 0 failed, timingStrict=1.

Item 2 measured (#1440 at 826f5f355 vs baseline #1442 at 2614f6f96; timer callbacks that ran after their owner test
ended, by owner module and the code that scheduled them; controls passed in both; only failure in both main shards the
known videoGrabber probe artifact): nothing found that #1420 stops from running. What ran late in the baseline and less
with #1420 is the boot timers (now run inside their own test), long intervals ticking fewer times in a shorter run (30
s pollers, the 5 s `listen` interval), and the fullscreen and sync.message timers charged to different owner modules.
Limit: the probe sees timers only.

NEW, pre-existing and amplified by #1420: `capabilities.fullscreen`'s 500 ms native timer, started when a test leaves
speak mode (`capabilities.fullscreen(false)`, services/app-state.js:3290), resolves its promise in a later test, and
`doProcessButtons` then runs `processButtons()` on the controller captured then (app-state.js:3327-3345), guarded only
by `isDestroyed` (a test's stub controller never sets it). Late runs from that timer: main 8,398 baseline -> 15,063
with #1420; pool 2,172 -> 3,468. The 500 ms pause hid part of it; the 100 ms pause lets more through.

## STOPPED (Rule #0.13, 2026-11-30): two self-inflicted errors close together

1. The sync.message test's first version read the previous test's destroyed appState (fixed, verified, committed in
   3e9b898e4).
2. The fullscreen fix (UNCOMMITTED in this worktree: app/utils/capabilities.js, tests/test-helper.js,
   tests/unit/utils/fullscreen-check-stops-test.js) put `pending_fullscreen_checks: new Set()` inside capabilities.js's
   `functions` object, which is copied onto `capabilities` by function_maker (capabilities.js:2332-2338): a non-function
   entry is treated as a nested object of functions, so the Set never arrives and the global afterEach threw in every
   test (471 of 472 failed locally). The red test before the fix was correct (the check settled during the next test).
Resume: define `capabilities.pending_fullscreen_checks = new Set()` outside `functions` (next to the top-level
assignments near capabilities.js:100), keep `cancel_pending_fullscreen_checks` inside `functions`, rebuild, rerun the
sample (it then has to pass), falsify (cancel call disabled), commit. Then: one probe run with both fixes in CI.

Persistence (Traci asked, 2026-11-30): NOT covered by the probe. Persistence work continues mostly through IndexedDB
request callbacks, which the probe does not tag, so a persistence chain resumed through IndexedDB is invisible to it.
Seen only: persistence-sync's long timers (time_promise 30 s / 120 s, check_remote 15 s) pending at the snapshot.
Original item 4 suspects (utils/persistence.js check_again 5 s, refresh_data_urls 2 s, behind promise callbacks) are
not verified either way. Needed: tag IDBRequest/IDBTransaction callbacks and ajax callbacks in the probe, a control
timer -> IndexedDB -> timer, then re-measure the persistence modules against the baseline.

## Fullscreen check leak fixed (resumed 2026-11-30 after the stop)

Fix as written under "STOPPED": `capabilities.pending_fullscreen_checks = new Set()` is now a top-level assignment
next to `capabilities.queued_db_actions` (outside `functions`, so function_maker never sees it);
`cancel_pending_fullscreen_checks` stays in `functions`; the global afterEach in tests/test-helper.js calls it after
`sync.cancel_pending_messages()`. Production never calls it.
- One build. Sample `--filter '/fullscreen|sync|app_state|frame_listener|remote/i'`: 789 tests, 785 passed, 4 skipped,
  0 failed (the new module's two tests pass; the second waits 700 ms and sees no settle).
- Falsified (mutant build, cancel call commented out in test-helper.js, restored after): test 2 of
  `fullscreen-check-stops-test.js` red, test 1 green.
- Lint: eslint on the three changed files clean; capabilities.js has no `.eslint-todo` rows, so the line shift moves
  no baseline entry. (A full `lint:js:ci` run here was polluted by a leftover local `dist-test/` folder; CI has none.)
Next: plan step 1, probe v2 on the trial branch with both fixes cherry-picked.

## Plan step 1: probe v2 (trial branches only; 2026-11-30)

Probe branch `traci/test/late-work-probe` (#1440) merged #1420's local head 846d3c5f8 (both leak fixes); baseline
`traci/test/late-work-probe-baseline` (#1442) gets the identical probe files. New in v2
(`tests/helpers/late-work-probe.js`):
- Ownership carried through IndexedDB, XHR, FileReader and WebSocket callbacks (on* setters and listeners).
- LATE-LISTENER: a window/document listener an ended test left attached, when it fires (not re-owned, so jQuery's
  single document dispatcher cannot swamp the other counts).
- LATE-EFFECT: what leftover work does: storage writes, IndexedDB put/add/delete/clear/open/deleteDatabase,
  xhr.send, fetch, $.ajax.
- STATE-LEFT: localStorage, cookie and window globals at a test's start vs after its teardown.
- Frames: the bundle has no per-module file names, so the old file filter never matched; probe frames are now
  dropped by function name, anonymous frames kept, keys without line numbers (comparable across branches).
- Controls (`late-work-probe control`): timer -> IndexedDB -> timer + IDB put, timer -> XHR listener -> timer +
  xhr.send, a window listener left attached that writes storage, localStorage and a global left. All pass.
Wrong turns, each found locally: (a) `Storage.prototype` is not the DOM class in the test page (the tests file
failed to load, testem waited forever): the prototype now comes from `localStorage`; (b) a wrapper function around
`$.ajax` dropped the helpers the app keeps on it (`meta_push`, `metas`, `upload_params_*`, utils/extras.js:440-522)
and hung persistence-sync (bisected with a local `?lwpoff=` switch: only `ajax` mattered): now a transparent Proxy.
Local sample (controls, dbman, persistence*, stashes, sync, app_state): 524 tests, 516 passed, 8 skipped, 0 failed.
Not covered: IndexedDB contents a test leaves (writes by leftover work are covered), Ember singleton fields,
postMessage between frames.
Next (step 2): push both trial branches, read the summaries in both shards. Full serial is a separate trial.

## Plan step 2: probe v2 measured in CI (2026-11-30)

Runs: probe #1440 at 087731017 (#1420 + both leak fixes) run 46539885438; baseline #1442 at 199c85820 (develop
eeb84453a) run 46539889930. Read from the RAW run-log archive (`/actions/runs/<id>/logs`): `gh run view --log` cut the
probe's main log after test 2001. Totals: probe main 3397 / pass 3366 / skip 30 / fail 1, pool 1830 / 1818 / 7 / 0;
baseline main 3374 / 3343 / 30 / 1, pool identical. The only failure in both is the known videoGrabber probe artifact.
Controls passed in both main shards (all three tests ok). Summaries read at 3,200 (main) and 1,800 (pool).
- LATE-ASSERT: controls only, both runs.
- LATE-SCHED (delay >= 50 ms from leftover work, sync off): baseline 467 main / 266 pool; probe 8 main / 0 pool: 5
  controls plus `Button` (backburner.later 100 ms via update_state x2, setTimeout 55 ms x1). To classify.
- LATE-EFFECT (storage, IndexedDB, xhr, fetch, $.ajax by leftover work): controls only in the probe run; the baseline
  adds create-board-new steppers' xhr/ajax (36), gone with #1420.
- LATE-LISTENER: same in both (pre-existing). document click listeners left by `account-rail` and
  `user/board-detail trial through folders` tests (Class.init) fire on later clicks (~14k / ~11k); a document keydown
  listener added per app boot (Object.initialize, an initializer) is left by every booting test. No effects recorded.
- STATE-LEFT: same in both (pre-existing); almost all `lingolinqStash-test` changed (stash write check), plus a few
  persistence-sync stash keys.
- LATE-RUN sources: what runs late without a recorded effect. With #1420 more of stashes' 500 ms persist/flush
  `later` and the 1 s check_scanning timers run after their test. Caveat: summaries keep only the top 250 keys, so a
  0 on the baseline side below the cap is not evidence of absence.
Next (step 3): classify. First verify the "no effect" reading for the stash flush (does a late flush write anywhere the
probe does not see?), then Button, then the leftover document listeners. #1420 stays held.

## Plan step 3: classification so far (2026-11-30)

- Stash timers (services/stashes.js): persist_object's and flush_db_id's 500 ms `later` only act when `done` is false;
  outside an installed app `done` is set before the timer (CONFIRMED stashes.js:279-336), so a late run is a no-op.
  db_persist returns on a destroyed service. NOTE: stashes writes localStorage by property assignment
  (`localStorage[key] = ...`, stashes.js:83/340), which the probe's setItem hook cannot see.
- app-state `_domainSync` (app-state.js:263) and `check_scanning`'s 1 s timer (app-state.js:2040) return on a destroyed
  app-state; every app-state in tests comes from a per-test owner (grep: no other instances).
- Empirical guard check (temporary local build, never committed, reverted; probe reported whether each guard let a LATE
  call through): owner modules app_state, persistence, CreateBoardNewComponent, capabilities, frame_listener, session,
  pictureGrabber, Button, User, Board, app-state services: 711 tests, 0 failed. Late calls blocked / passed:
  check_scanning 6815 / 0, persist_object 2620 / 0, db_persist 586 / 0, _domainSync 403 / 0.
- Button (`extra_actions`, utils/button.js:1364): late update_state sets its own test's Button and runs a page-wide
  `.button[data-id='undefined']` lookup (the tests create buttons without ids) that cannot match. The guard build did not
  see it run late locally, so this rests on reading only.
- account-rail document click/keydown listeners: removed in willDestroy (account-rail.js:266-267), but the tests create
  the component with factoryFor().create() and never destroy it. Late handler returns unless that orphan's menuOpen is
  true. Harmless, accumulates; test-side fix, separate PR.
- MUST FIX (pre-existing, not from #1420): instance-initializers/keyboard-activation.js:58 adds a document keydown
  handler per app-instance boot and never removes it. In tests they accumulate; each calls `el.click()` on
  Space/Enter for a role=button/role=link/tabindex element, so a later test's key press clicks once per earlier boot.
  Next: red test (two tests in one module, the second counts clicks from one Space), fix at source (remove the
  listener when the app instance is destroyed), falsify. Where it lands (#1420 or its own PR): Traci to decide.

## keyboard-activation leak fixed (Traci 2026-11-30: fold into #1420)

Facts: `initialize` was called with the app instance but ignored it; nothing else imports the module (grep); Ember
5.12 and `registerDestructor` already used the same way in instance-initializers/offline-shell.js (CONFIRMED).
Fix (a06ca612a): `registerDestructor(appInstance, ...)` removes the handler when the instance is destroyed. Production
keeps its one handler for the page's life.
Test `tests/unit/instance-initializers/keyboard-activation-test.js`: test 1 boots an instance; test 2 focuses a
role=button in #ember-testing, sends one Space keydown, expects 1 click. RED on the unfixed build: 2 (the earlier
instance's handler); this build is also the falsification (no destructor = the old code). GREEN with the fix.
Sweep with the fix: the new module plus every test file that mentions keydown (classic-rail-dropdown, section-menu,
OrganizationsController, bound-select search x2, the sentence bar hears select, boards-layout-toggle): 48 tests, 48
passed; the new test ran 41st, after 40 booting tests, and still saw one click.
Next: probe run in CI with this fix to confirm the per-boot keydown listeners are gone; then step 4 review of what is
left (account-rail tests' undestroyed components: separate, harmless).

## Plan step 4: probe re-run with all three fixes (2026-11-30)

#1440 at c8b99ef28 (this PR at d3893d2c9 plus the probe), run 46547512675, raw run-log archive. Main 3399 / pass 3368 /
skip 30 / fail 1 (the known videoGrabber probe artifact); pool 1830 / 1818 / 7 / 0. Controls and both
keyboard-activation tests ok. Compared with the probe run before the keyboard fix (087731017):
- Leftover listener fires, main: 36,685 -> 221. From the keyboard-activation initializer: 7,915 -> 0.
- account-rail and board-detail `document` click listeners (still attached; tests do not destroy their components):
  14,036 / 11,484 / 2,552 fires -> 55 / 45 / 10. PLAUSIBLE: most of those clicks were the keyboard leak's extra
  `el.click()` calls (one per earlier boot per Space or Enter). Their handlers return unless that orphan's menu is open.
- Late delays with sync off: the 5 controls only (pool 0). The 3 `Button` rows did not land late in this run; timing-
  dependent, not changed, classified harmless in step 3.
- Late effects and late assertions: controls only. State left: unchanged (pre-existing).
Result: no leftover work found that changes another test's state, apart from the account-rail / board-detail
listeners (pre-existing, harmless handlers; separate change to those tests). Blind spots stay as listed in the PR body.

## Reviews of the three leak fixes (4f4961c1f..e731b04b1) and what changed after them (2026-11-30)

PII preflight exit 0; both passes read only its diff file.
`REVIEWED=range 4f4961c1f (4f4961c1fb5832496d80d461ae9b1b592f0063e4) ... e731b04b1 (e731b04b1f52414a6e9d53bdc56ce9da793eeafb) in /home/tracid/LingoLinq-AAC-2b`
- Senior-dev `/review-pr` (same agent as the code: checklist coverage, not independence): Approve with comments, two
  Low (the sync test pair fails falsely when test 2 runs alone; a future early return could add `null` to the
  fullscreen set).
- Adversarial (fresh agent): ship; 6 Low, each checked by me against the code before acting:
  1. fullscreen pair had no positive control; mutants (enable branch untracked, `.delete(check)` dropped) survived.
  2. sync pair false-red when test 2 runs alone; re-sends 2 to 9 untested (delete-after-add mutant survived).
  3. comments promised "cannot run during later tests"; a re-send already in `crypto.subtle.digest` when the cancel
     runs still goes out, and work started after the global afterEach is only cancelled at the next test's end.
  4. three wrong statements: this log said sync.message "re-sends 10 times" (it sends 10 times: 9 re-sends), and
     ".eslint-todo rows at lines 549 to 1041" (also 135); the fullscreen test said the probe "counted 8,398 such runs"
     of buttons re-processed (it counted late runs of the timer; doProcessButtons can return early).
  5. no full-serial run includes the three fixes (#1439 predates them).
  6. one revert unit carries three separate fixes and a production file.
Done in e0447430d: 1, 2 (new tests below), 3 (comments reworded to "pending when a test ends"; the harness also cancels
in a global beforeEach), 4 (both log statements corrected in place, marked; the test comment rewritten). 5: full-serial
trial next. 6: the PR body lists the three fixes as separate items.
Tests: fullscreen 4 tests (positive control; settles and leaves the set; enable branch through `window.full_screen`,
cancelled), sync 3 tests (test 2 compares with test 1's count; cancel after one re-send). Sample with the change
(`/fullscreen|sync|app_state|frame_listener|remote|keyboard-activation ends/i`): 794 tests, 790 passed, 4 skipped,
0 failed. Mutant build (restored from copies, hashes checked): enable branch untracked -> fullscreen test 4 red;
`.delete(check)` dropped -> fullscreen test 3 red; sync delete-after-add -> sync tests 2 and 3 red.

## Full-serial trial #1446 (e7e8acb8c into staging, DO NOT MERGE, closed) (2026-12-01)

Run 46555046184, raw run-log archive: `ember-full-serial` 5,183 tests, 5,140 passed, 37 skipped, 1 failed:
`utterance set_button_list - should properly handle + and : notations` ("can" instead of "cans"). Not from this PR:
- Cause (CONFIRMED in code and by a local diagnostic): `utterance.modify_button` skips a modifier whose random
  `mod_id` (0 to 9999) matches one already on the word; unstubbed, 3 of 20,000 tries dropped the modifier. That it is
  what fired in this run is inferred: part of speech, `i18n.substitutions` and stubbed `Math.random` were ruled out by
  reading, and the test passes in every other run here.
- Pre-existing: the same test failed the same way ("cas", `+n` dropped) on `traci/fix/batch-recording-attach`
  (run 46449056987), a branch with none of this PR's changes; 2 of the 12 runs with a failed Ember job among the last
  200 CI runs.
- Fixed separately in #1447 (traci/fix/utterance-modifier-id-collision).
Everything else in the run matches #1439: no other `not ok`; `[RETRY]` 0, LEAK-CHECK 0, `[late-read]` 0, "failed to flush"
0, `[owner-gone]` 13 and redirect 3 (#1439: the same). The three leftover-work fixes ran in full-serial order for the
first time.

## Round 2: adversarial review of the fix diff (e731b04b1..45e99c7b7) and what changed (2026-12-01)

PII preflight exit 0. `REVIEWED=range e731b04b1 (e731b04b1f52414a6e9d53bdc56ce9da793eeafb) ... 45e99c7b7 (45e99c7b728dd8751b128fae6a578c729a87e6ff) in /home/tracid/LingoLinq-AAC-2b`
Verdict: ship, 7 Low. Checked by me: the sync size-0-after-cancel assertion could not fail; `window.full_screen` is
never set in the repo (grep: only the test); the sync.message log correction was not marked.
Traci (2026-12-01): fold the fixes in before merge, no third review round. Done:
1. Each global hook hid the other's removal: the cancel moved to tests/helpers/speak-mode-leftovers.js and
   tests/unit/helpers/speak-mode-leftovers-test.js pins it as both a global beforeEach and afterEach.
2. Sync test 3 asserts one pending timer before the cancel (the old check after the cancel was a tautology).
4. The hook comment now states its two limits (a module's `before` work is cancelled; work started while
   runBootTimersNow drains earlier timers is not caught) instead of "can only belong to an earlier test".
7. `window.full_screen` comment reworded (optional native-shell hook, never set in this repo); the sync.message log
   correction is now marked.
Left as follow-ups: 3 (log what the beforeEach cancels), 5 (sync test 3's fixed 750 ms window on a slow runner), 6
(QUnit reorder keeps a failed paired test red in local watch mode; CI unaffected).
Sample (`/fullscreen|sync|app_state|frame_listener|remote|keyboard-activation ends|speak-mode leftovers/i`): 795 tests,
791 passed, 4 skipped, 0 failed. Mutants: a combined build first (all three at once) proved only the beforeEach one,
because testem prints the first failed assertion per test and the hook mutants disturbed the sync counts; then one
build per mutant: afterEach dropped -> registration test red on "global afterEach"; the sync timer's self-removal
dropped -> sync test 3 red on the pending-size check (2, expected 1) with its count check passing.

## Full-PR /review-pr before merge (Traci asked, 2026-12-01; an extra round, her call as the responsible developer)

`REVIEWED=PR lingolinq/LingoLinq-AAC#1420 at b87fc83ae5fea6fc1ed3ee14fb7b7d690856eca9` (PII preflight exit 0; 35 files).
Approve with comments: 0 Critical, 0 High, 0 Medium, 5 Low (same agent as the code: checklist coverage, not
independence). Traci: fix only what is a real problem. Each checked:
1. boot-timers-test's 300 ms leftover timer: NOT a real problem. In every CI log on hand (#1440 v1 and v2 and v3, the
   baseline, #1446 full serial) each test of the pair took 42 to 49 ms including hooks, so the timer is about 100 ms
   old when the second body checks it: about 3x margin, never close.
2. runBootTimersNow's 25-step cap is silent: NOT a real problem. Reaching it returns, and the remaining timers fire at
   their own time, exactly as before this PR; a warning would only add a log line.
3. The pause comment in tests/helpers/jasmine.js said as fact "some leftover work no longer runs at all before the run
   ends" (from an early probe); the later measurement ("Item 2 measured") found nothing this PR stops from running,
   timers only. REAL (a wrong statement): rewritten to give the probe's results and blind spots. Comment only; eslint
   findings for the file equal its baseline rows.
4. The retry gate matches "global failure:" anywhere in a [RETRY] line, including a test name: no test is named so; nit.
5. Round-2 follow-ups, unchanged (log what the beforeEach cancels; sync test 3's fixed 750 ms window; QUnit reorder in
   local watch mode).

## Review follow-ups done here instead of later (Traci, 2026-12-01)

The three Low items listed as follow-ups since round 2, fixed in this PR:
- The global beforeEach cancel logs what it stops: both cancels return a count; `[late-speak-work] N piece(s) of an
  earlier test's speak-mode work cancelled before: <test>`; scripts/ci-late-work-summary.sh counts and lists the tag.
  In the local sample of 796 tests it logged nothing (the cancel caught nothing there); CI will show the whole suite.
- Sync test 3 waits for the first re-send to arrive (waitUntil, 900 ms deadline, the next send is due at 1,000 ms)
  and then cancels, instead of a fixed 750 ms; its time fell from about 1.6 s to 1.36 s.
- The paired tests' guard messages explain QUnit's reorder (a reused tab runs a previously failed test first, until a
  green run or sessionStorage.clear()).
One self-inflicted error on the way, caught by re-reading the diff before lint: an extra `)` in the sync test.
Checks: ci-late-work-summary, ci-retry-gate and ci-ember-run-blocks script tests pass; eslint clean (sync.js findings
equal its baseline rows); sample `/fullscreen|sync|app_state|frame_listener|remote|keyboard-activation ends|speak-mode
leftovers/i`: 796 tests, 792 passed, 4 skipped, 0 failed. Mutants (one build, separate modules and assertions, restored
from copies with hashes checked): beforeEach registered without the log -> registration test red on its beforeEach
assertion; cancel_pending_messages not returning its count -> log test red on "stopped the pending re-send"; the sync
tests stayed green, as expected (the cancel still happens).
Note: CI run 46580726999 (b87fc83ae) shows `rspec` failure only because the run was cancelled when 1e69e1e1b was
pushed (rspec shards cancelled at 05:13, gate then failed); no test failed.

## Adversarial review of the last commits (45e99c7b7..494ea29cf) and what changed (2026-12-01, UTC)

PII preflight exit 0. `REVIEWED=range 45e99c7b7 (45e99c7b728dd8751b128fae6a578c729a87e6ff) ... 494ea29cf (494ea29cf84d31b83727964d451f434b28e00181) in /home/tracid/LingoLinq-AAC-2b`
Verdict: ship, 5 Low (4 CONFIRMED, 1 PLAUSIBLE), no production change. Traci: fold them all in, then stop the rounds.
1. The log test exercised only the sync half of the count; a fullscreen cancel returning 0 survived. Corrections to
   this log and to commit c789a1726's message: "cancel not returning its count -> log test red" covered the sync count
   only.
2. The test name in the log line was not checked.
3. speak-mode-leftovers.js said runBootTimersNow "drains" earlier timers; it skips them (boot-timers.js). The uncaught
   window is anything an earlier test's leftover work starts after the global beforeEach, until that test's afterEach.
   jasmine.js said the found leftover work "is stopped at its source"; only keyboard-activation is.
4. Correction: the "900 ms deadline, the next send is due at 1,000 ms" in this log (section "Review follow-ups done
   here") and in c789a1726's message is wrong: waitUntil's timeout sums its nominal poll intervals, not wall-clock time
   (node_modules/@ember/test-helpers .../wait-until.js), and the next re-send is due about 500 ms after the previous one
   ran. The outcome is safe: a slow runner fails with the timeout message or on the exact count, never passes wrongly.
5. PLAUSIBLE: the log test assumed nothing pending at its start; it now counts from what was pending.
Fixed together: the log test leaves a sync re-send and a fullscreen check pending, expects before + 2, both sets
emptied, and a line ending with the current module and test name; comments reworded. Sample (same filter as before):
796 tests, 792 passed, 4 skipped, 0 failed. Mutants, one build each, restored from copies with hashes checked:
fullscreen cancel returning 0 -> red on "counted the pending re-send and the pending fullscreen check"; the log line
without the test name -> red on "names the test it ran before", with the earlier assertions passing.
By Traci's decision, no further review round on this last commit (test assertions and comments only).
