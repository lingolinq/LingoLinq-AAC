import { module, test } from 'qunit';
import { settled } from '@ember/test-helpers';
import { setupRenderingTest } from 'frontend/tests/helpers';
import buttonTracker from 'frontend/utils/raw_events';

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
 * Task log: docs/task-management/2026-11-29_ember-post-test-pause.md.
 */
module('Unit | Helper | boot timers run early in rendering-test setup', function(hooks) {
  let startedAt = 0;
  hooks.beforeEach(async function() {
    // Registered before setupRenderingTest, so this runs before its hooks boot the app. Work an EARLIER
    // test left pending is waited out first, so only this test's own boot and setup are timed.
    await settled();
    startedAt = Date.now();
    buttonTracker.scanning_enabled = true;
    buttonTracker.dwell_enabled = true;
  });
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
