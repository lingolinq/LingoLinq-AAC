import { module, test } from 'qunit';
import { settled } from '@ember/test-helpers';
import { setupRenderingTest, setupTest } from 'frontend/tests/helpers';
import { setupTest as upstreamSetupTest } from 'ember-qunit';
import { setupBootTimersEarly, settledAfterOwnTimers } from 'frontend/tests/helpers/boot-timers';
import { buildWaiter } from '@ember/test-waiters';
import buttonTracker from 'frontend/utils/raw_events';
import { _backburner } from '@ember/runloop';

/*
 * A rendering test's setup boots an app instance, and that boot schedules run-loop timers: app_state's
 * check_scanning (1 s, services/app-state.js), which then schedules retry_images (another 1 s), the
 * stashes.flush backstop (1.5 s, services/stashes.js) and the domain-settings sync (0.5 s). ember-qunit's
 * setupRenderingContext waits for settled(), so every rendering test used to spend about 2 s in setup
 * waiting those out. tests/helpers/index.js runs them early instead (tests/helpers/boot-timers.js).
 *
 * Both halves are pinned: setup is fast, AND the timers still ran. check_scanning's delayed half resets the
 * shared buttonTracker flags, which clears whatever an earlier test left there; cancelling the timers instead
 * of running them would drop that reset.
 *
 * Each module first waits out work an EARLIER test left pending (so only this test's own boot is timed), while
 * the globals still point at that test's destroyed app: a leak-check failure here usually belongs to the test
 * that ran before this one. The flags set here are put back after each test.
 * Task log: docs/task-management/2026-11-29_ember-post-test-pause.md.
 */

// Register BEFORE the setup call, so this runs before the app boots. onArmed runs once leftovers are waited out.
function armBeforeBoot(hooks, onArmed) {
  let saved = null;
  hooks.beforeEach(async function() {
    await settled();
    saved = { scanning: buttonTracker.scanning_enabled, dwell: buttonTracker.dwell_enabled };
    if (onArmed) { onArmed(); }
    buttonTracker.scanning_enabled = true;
    buttonTracker.dwell_enabled = true;
  });
  hooks.afterEach(function() {
    if (saved) {
      buttonTracker.scanning_enabled = saved.scanning;
      buttonTracker.dwell_enabled = saved.dwell;
      saved = null;
    }
  });
}
module('Unit | Helper | boot timers run early in rendering-test setup', function(hooks) {
  let startedAt = 0;
  armBeforeBoot(hooks, function() { startedAt = Date.now(); });
  setupRenderingTest(hooks);

  test('setup does not wait out the boot timers', function(assert) {
    const setupMs = Date.now() - startedAt;
    assert.ok(setupMs < 1000, 'rendering-test setup took ' + setupMs + ' ms; the boot timers alone take about 2,000 ms');
  });

  test("the boot check_scanning still ran before the test body (it resets buttonTracker's flags)", function(assert) {
    assert.false(buttonTracker.scanning_enabled, 'scanning_enabled was reset');
    assert.false(buttonTracker.dwell_enabled, 'dwell_enabled was reset');
  });
});

/*
 * Unit tests boot an app instance too (setupContext), with the same timers. With the project's setupTest
 * (tests/helpers/index.js, waitForSettled: false) a test that awaits settled() used to wait them out in its
 * body (about 2 s); a module on ember-qunit's own setupTest waited the 1.5 s flush backstop in teardown.
 * Both now run the test's own boot timers early, before the module's own hooks (after primeAllServices with the
 * project setupTest; ember-qunit's setupTest does not prime).
 */
function unitBootTimerTests(hooks, label) {
  test(label + ': settled() in the body does not wait out the boot timers', async function(assert) {
    const startedAt = Date.now();
    await settled();
    const ms = Date.now() - startedAt;
    assert.ok(ms < 1000, 'settled() took ' + ms + ' ms; the boot timers alone take about 2,000 ms');
  });

  test(label + ": the boot check_scanning still ran before the test body (it resets buttonTracker's flags)", function(assert) {
    assert.false(buttonTracker.scanning_enabled, 'scanning_enabled was reset');
    assert.false(buttonTracker.dwell_enabled, 'dwell_enabled was reset');
  });
}

module('Unit | Helper | boot timers run early in unit-test setup', function(hooks) {
  armBeforeBoot(hooks);
  setupTest(hooks);
  unitBootTimerTests(hooks, 'project setupTest');
});

module('Unit | Helper | boot timers run early with setupBootTimersEarly', function(hooks) {
  armBeforeBoot(hooks);
  upstreamSetupTest(hooks);
  setupBootTimersEarly(hooks);
  unitBootTimerTests(hooks, "ember-qunit's setupTest");
});

/*
 * Only the current test's own timers run early. A timer an EARLIER test left pending fires at its own time, as it
 * did before, so whatever it disturbs shows up where the detectors look instead of being drained in setup.
 * The two tests run in order (QUnit keeps a module's order); the module's after hook cancels the timer.
 */
module("Unit | Helper | boot timers: an earlier test's timer is not run early", function(hooks) {
  let ran = false;
  let leftover = null;
  setupTest(hooks);
  hooks.after(function() {
    if (leftover !== null) { _backburner.cancel(leftover); }
  });

  test('a test that leaves a 300 ms timer pending', function(assert) {
    leftover = _backburner.later(function() { ran = true; }, 300);
    assert.ok(leftover, 'a timer was left pending');
  });

  test("the next test's setup does not run it", function(assert) {
    assert.notStrictEqual(leftover, null, 'the earlier test ran first and left its timer');
    assert.false(ran, "the earlier test's timer has not run by the time this body starts");
  });
});

/*
 * settledAfterOwnTimers runs this test's own timers early, then still waits for settled(): work runBootTimersNow does
 * not drain (here a pending test waiter, ended by a native timer) must be finished when it returns.
 */
module('Unit | Helper | settledAfterOwnTimers still waits for settled()', function(hooks) {
  setupTest(hooks);

  test('a pending test waiter has finished when it returns', async function(assert) {
    const waiter = buildWaiter('boot-timers-test:settled-after-own-timers');
    const token = waiter.beginAsync();
    let done = false;
    setTimeout(function() { done = true; waiter.endAsync(token); }, 50);
    await settledAfterOwnTimers();
    assert.true(done, 'settled() waited for the test waiter');
  });
});
