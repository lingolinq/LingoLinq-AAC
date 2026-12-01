import sync from 'frontend/utils/sync';
import capabilities from 'frontend/utils/capabilities';

/*
 * Leftover work a test starts when it leaves speak mode: sync.message re-sends a partner message 9 times, 500 ms apart
 * (utils/sync.js), and capabilities.fullscreen's 500 ms check re-processes the captured controller's buttons when it
 * settles (utils/capabilities.js, services/app-state.js doProcessButtons). tests/test-helper.js registers this as a
 * global afterEach, which cancels what is pending when a test ends, and as a global beforeEach, which catches what was
 * started after that cleanup (a promise chain still running). Two limits:
 * - QUnit runs a module's `before` hooks before the global beforeEach, so work a module starts for itself in `before` is
 *   cancelled too: start it in `beforeEach` or in the test.
 * - Work started by an earlier test's run-loop timers while the module's own beforeEach drains them (runBootTimersNow,
 *   tests/helpers/boot-timers.js) is not caught and runs during the current test.
 * Production never calls the two cancels. Measured with the late-work probe: task log 2026-11-29_ember-post-test-pause.
 * tests/unit/helpers/speak-mode-leftovers-test.js checks that both hooks stay registered.
 */
export function cancelLeftoverSpeakModeWork() {
  sync.cancel_pending_messages();
  capabilities.cancel_pending_fullscreen_checks();
}
