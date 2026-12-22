import { _backburner } from '@ember/runloop';
import * as QUnit from 'qunit';
import { settled } from '@ember/test-helpers';

// A rendering test boots an app instance in setupContext, and that boot schedules run-loop timers:
// app_state's check_scanning (1 s, app/services/app-state.js check_scanning) which then schedules
// retry_images (1 s), the stashes.flush backstop (1.5 s, app/services/stashes.js flush), flush_db_id's
// backstop (0.5 s) and the domain-settings sync (0.5 s, app/services/app-state.js setup). ember-qunit's
// setupRenderingContext then waits for settled(), which waits those timers out: about 2 s per test.
//
// runBootTimersNow runs them early instead, without changing app code or production timing. It takes
// the earliest pending timer THIS test scheduled (its hooks included; see firstIdThisTest), moves its due
// time to now, lets backburner run it through its own run loop, yields a macrotask so promise work it
// started can settle, and repeats. A timer an earlier test left behind is not touched: it fires at its own
// time, as before, where the detectors look. This test's pending timers run in their order, one per step.
// A timer that one of them schedules is due at (now + its wait) on this compressed clock (backburner
// sets a due time when it schedules), so it can run ahead of an older timer it would have followed:
// retry_images (1 s after check_scanning's callback) now runs before the 1.5 s flush backstop, which it
// used to follow. Those two are independent. Their effects still happen; this
// matters because check_scanning's delayed half resets the shared buttonTracker flags each boot.
//
// Reads backburner's private timer list ([executeAt, id, target, method, args, stack] per timer, sorted
// by executeAt; ember-source dist/packages/backburner.js/index.js). timerList checks that shape (whole
// entries, a numeric due time and id, sorted) and throws if an Ember upgrade changes it, rather than
// writing into the wrong field.
// Unit tests boot an app instance too: the project's setupTest (tests/helpers/index.js) runs this after
// primeAllServices; a module on ember-qunit's own setupTest (no priming) opts in with setupBootTimersEarly.
// In a unit test this also runs boot work that used to be cut short: with no settled() wait in teardown, a
// fast test's app was destroyed before check_scanning's delayed half or the domain sync ran.
// Pinned by tests/unit/helpers/boot-timers-test.js.

const TIMERS_OFFSET = 6;
// Only this test's timers due within this window are run now; the longest boot chain measured is
// check_scanning (1 s) then retry_images (1 s). A timer due later is left alone, as before.
const HORIZON_MS = 2500;
// A bound on steps, so a timer that keeps rescheduling itself cannot loop forever.
const MAX_STEPS = 25;

function timerList() {
  const timers = _backburner._timers;
  const shaped = Array.isArray(timers) && timers.length % TIMERS_OFFSET === 0 &&
    (timers.length === 0 || (typeof timers[0] === 'number' && typeof timers[1] === 'number')) &&
    (timers.length <= TIMERS_OFFSET || timers[0] <= timers[TIMERS_OFFSET]);
  if (!shaped || typeof _backburner._reinstallTimerTimeout !== 'function') {
    throw new Error('tests/helpers/boot-timers.js: backburner internals changed; update runBootTimersNow');
  }
  return timers;
}

const nextMacrotask = () => new Promise((resolve) => setTimeout(resolve, 0));

// Backburner numbers timers in order (a counter in `_later`). The first id the current test can have is read when
// the test starts, before any of its hooks boot the app; a pending timer with a lower id belongs to an earlier test.
let firstIdThisTest = Infinity;
function nextTimerId() {
  const id = _backburner.later(function() {}, 3600000);
  _backburner.cancel(id);
  return id + 1;
}
QUnit.testStart(function() { firstIdThisTest = nextTimerId(); });

export async function runBootTimersNow() {
  for (let step = 0; step < MAX_STEPS; step++) {
    const timers = timerList();
    const now = Date.now();
    // The earliest pending timer this test scheduled (the list is sorted by due time).
    let i = 0;
    while (i < timers.length && timers[i + 1] < firstIdThisTest) { i += TIMERS_OFFSET; }
    if (i >= timers.length || timers[i] > now + HORIZON_MS) { return; }
    if (timers[i] > now) {
      // Due now, placed after every entry already due so the list stays sorted.
      const entry = timers.splice(i, TIMERS_OFFSET);
      entry[0] = now;
      let at = 0;
      while (at < timers.length && timers[at] <= now) { at += TIMERS_OFFSET; }
      timers.splice(at, 0, ...entry);
    }
    _backburner._reinstallTimerTimeout();
    await nextMacrotask();
  }
}

// For a module that uses ember-qunit's setupTest directly: call right after it.
export function setupBootTimersEarly(hooks) {
  hooks.beforeEach(function() {
    return runBootTimersNow();
  });
}

// settled() for a test that schedules run-loop timers of its own after setup (setting app-state's currentUser starts
// check_scanning's 1 s delayed half, then retry_images 1 s later): runs this test's own pending timers first, the same
// way as at boot, then waits for settled(). settled() would have waited until those run-loop timers ran anyway, so
// work INSIDE the run loop ends in the same state. What can differ: native setTimeout, native promises and other
// async work outside the run loop get less real time before the next assertion, code reading Date.now() sees less
// elapsed time, and a timer scheduled by an early-run timer can run before an older one (see runBootTimersNow). Use
// it only where the test's assertions depend on run-loop work. Timers due beyond HORIZON_MS are left to settled(), and
// an earlier test's timers are not touched. Pinned by tests/unit/helpers/boot-timers-test.js.
export async function settledAfterOwnTimers() {
  await runBootTimersNow();
  await settled();
}
