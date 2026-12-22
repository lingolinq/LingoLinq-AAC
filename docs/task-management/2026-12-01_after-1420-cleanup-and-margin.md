# After #1420: lessons, test cleanup, CI speed margin (2026-12-01)

Traci, 2026-12-01: one PR for (1) the durable lessons from #1420 and #1447, (2) the tests that leave undestroyed
components with `document` listeners attached, (3) the CI speed margin (the two modules still about 2 s per test).

## Learnings consulted (Rule 0.8)

- learnings-archive/2026-10.md, "Do not set `speak_mode` on the real app-state in a test that is not about it": setting
  it runs `monitor_scanning` -> `check_scanning`, which starts `sync.send_update` and a 1000 ms `runLater` inside the
  test; answer a guard's read through a pass-through stub instead. Directly relevant to (3).
- No entry on undestroyed `factoryFor().create()` components (grep: account-rail, factoryFor, destroy the component).

## Plan

1. Lessons: create learnings-archive/2026-12.md (README shape: bold title, two to seven lines, one citation at HEAD).
2. Test cleanup: diagnose each test the late-work probe showed leaving `document` listeners (account-rail org mode,
   account-rail menu trigger name, user/board-detail trial through folders); fix in the test (destroy what it creates).
3. Speed margin: diagnose why `set-home modes start the home-board sync` and `app-state sync_send_utterance` still take
   about 2 s per test with the boot timers run early; fix per module without changing app timing.
4. One build at the end, targeted runs, mutants per fix.

## Lessons

learnings-archive/2026-12.md (new): testem reports only the first failed assertion per test; `gh run view --log` can
stop partway through a long log; `waitUntil`'s timeout is nominal poll time; a small random id as a duplicate guard
drops distinct items (#1447); `factoryFor().create()` objects are not destroyed with the owner; `settled()` waits for a
test's own timers to run, so running them first changes nothing but time. Every citation checked to resolve at HEAD.

## Test cleanup: undestroyed components

Cause (CONFIRMED): account-rail (components/account-rail.js willDestroy) and controllers/user/board-detail.js
(willDestroy, :973-979) remove their document/window listeners only in willDestroy; the tests create them with
`owner.factoryFor(...).create()`, which the owner does not destroy, so the listeners stayed attached. Fix: each module
tracks what it creates and destroys it in an afterEach registered after setupTest. Five modules: account-rail org mode,
account-rail menu trigger name, user/board-detail trial through folders (from the probe's list), plus account-rail
activeRow and account-rail collapse (same cause, found by the diagnostic below).
Evidence (temporary local diagnostic, never committed: document/window listeners a test leaves attached after its
teardown): every test leaves 5 (its own app boot's, a separate matter); the first test to load a component module
leaves one or a few more once per page (module-load listeners, not per-test). Before: the five modules left 7 to 25 per
test. After: 5, the floor. Mutant (destroy() made a no-op in all five): back to 7 to 25.
Not changed: probe rows "Acceptance | board-detail empty state" and "copying-board" (Module.callback, module-load
listeners), and Integration "classic-account-rail supervisors row" test 1 (the first test of the run, module load).

## Speed margin

Baseline (develop CI run 46671217541, main shard): set-home modes start the home-board sync, 10 tests, 20.7 s;
app-state sync_send_utterance, 18 tests, 21.5 s.
Cause (CONFIRMED in code and by a temporary local instrumentation, never committed): setting app-state's currentUser
after setup fires speak_mode_handlers (it observes currentUser.id), which calls check_scanning: a 1 s delayed half,
then retry_images 1 s later. Every `await settled()` waited them out (about 1 s), and each test's afterEach restoring
the user left another chain that the NEXT test's settled() waited out (the instrumentation showed the pending timers as
the previous test's).
Fix: `settledAfterOwnTimers()` (tests/helpers/boot-timers.js) runs this test's own pending timers, then settled();
settled() would have waited until they ran anyway, so each assertion sees the same state. Both modules' afterEach run
the test's own leftover timers before restoring stubs (try/finally), so none are left for the next test.
Local (filtered run): set-home 20.7 s -> 1.4 s; sync_send_utterance 21.5 s -> 8.6 s (one test still about 2.2 s: speak
mode schedules more timers than runBootTimersNow's 25-step cap; three about 1.1 s). Mutant (helper and afterEach runs
made no-ops): 20.7 s and 21.4 s.

## Adversarial review of #1449 (c5de40ffc) and what changed (2026-12-01)

PII preflight exit 0. `REVIEWED=PR lingolinq/LingoLinq-AAC#1449 at c5de40ffc8f1268fa607544eaa1a41fa2f63c614`
Verdict: ship with conditions; 2 Medium, 3 Low; nothing Critical or High. Traci chose option (a) for F2.
- F2 (Medium, CONFIRMED by me in tests/helpers/index.js:55-58): the async afterEach hooks added here ran before the
  queued-fetch hook and let Ember Data's flush happen first, so CI's strict queued-fetch check could no longer catch a
  fetch these modules left: a narrowed check. Fixed by restoring both afterEach hooks to develop's exact synchronous
  form. CORRECTION to the "Speed margin" section above: its afterEach change is undone, so the "Both modules' afterEach
  run the test's own leftover timers ... so none are left for the next test" sentence no longer holds (and was not
  true for the speak-mode test even then: its timers exceed runBootTimersNow's 25-step cap). Timings now (local):
  set-home 20.7 s -> 9.3 s; sync_send_utterance 21.5 s -> 11.3 s; about 22 s saved.
- F1 (Medium): "changes nothing but time" held only for run-loop work; native timers and promises get less real
  time, Date.now() advances less, chained timers can reorder (e.g. classic-view.js's native 1.5 s releaseTaps timer is
  now still pending at the assertion; no test reads it). Helper comment and lesson 6 reworded.
- F3 (Low): the "while its stubs are still in place" comment was false in the nested module; removed with the revert.
- F4 (Low): settledAfterOwnTimers had no self-test. Added: a pending @ember/test-waiters waiter ended by a native timer
  must be finished when it returns. Passes; red with the settled() call dropped (mutant build).
- F5 (Low): lesson 1 now cites app/frontend/testem.js (default TAP reporter) and says it was observed in this repo's
  runs; lesson 2 states the mechanism (gh matches step logs by name and has dropped long-named steps, cli/cli 7642).
Run (final code): the changed modules plus the boot-timer tests, 81 tests, 0 failed. Note: a long regex --filter did
not select the new self-test module; run alone it passes.
