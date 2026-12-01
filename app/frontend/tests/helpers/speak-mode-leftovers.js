import * as QUnit from 'qunit';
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
 * - Anything an earlier test's leftover work (a timer or promise still running) starts after the global beforeEach, in a
 *   module beforeEach or in the test body, is not caught or logged until the current test's afterEach; meanwhile its
 *   re-sends can go out on the current test's connection.
 * Production never calls the two cancels. Measured with the late-work probe: task log 2026-11-29_ember-post-test-pause.
 * What the beforeEach cancels is an earlier test's leftover work, so it logs a `[late-speak-work]` line naming the test
 * it ran before (scripts/ci-late-work-summary.sh lists those lines in the job summary, next to [owner-gone]).
 * tests/unit/helpers/speak-mode-leftovers-test.js checks that both hooks stay registered and that the line is logged.
 */
// Returns how many pieces of pending work it stopped.
export function cancelLeftoverSpeakModeWork() {
  return sync.cancel_pending_messages() + capabilities.cancel_pending_fullscreen_checks();
}
// The global beforeEach: the same cancel, and a log line when it stopped anything.
export function cancelLeftoverSpeakModeWorkBeforeTest() {
  const stopped = cancelLeftoverSpeakModeWork();
  if (stopped > 0) {
    const current = QUnit.config.current;
    const name = current ? `${current.module && current.module.name}: ${current.testName}` : '(between tests)';
    // eslint-disable-next-line no-console
    console.warn(`[late-speak-work] ${stopped} piece(s) of an earlier test's speak-mode work cancelled before: ${name}`);
  }
  return stopped;
}
