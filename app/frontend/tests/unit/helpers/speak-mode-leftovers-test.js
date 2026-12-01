import * as QUnit from 'qunit';
import { module, test } from 'qunit';
import { setupTest } from 'frontend/tests/helpers';
import sync from 'frontend/utils/sync';
import capabilities from 'frontend/utils/capabilities';
import { cancelLeftoverSpeakModeWork, cancelLeftoverSpeakModeWorkBeforeTest } from 'frontend/tests/helpers/speak-mode-leftovers';

/*
 * tests/test-helper.js registers the leftover speak-mode cancel (tests/helpers/speak-mode-leftovers.js) as a global
 * beforeEach (the logging variant) and afterEach. Each hook alone keeps the two-test modules in
 * fullscreen-check-stops-test.js and sync-message-resend-test.js green (the earlier test's pending work is cancelled
 * by one or the other), so neither of those notices one hook line being dropped. This pins both, and that the
 * beforeEach logs a [late-speak-work] line for what it stops (scripts/ci-late-work-summary.sh reports those).
 */
module('Unit | Helper | speak-mode leftovers hooks', function() {
  test('the cancel is registered as a global beforeEach and afterEach', function(assert) {
    assert.true((QUnit.config.globalHooks.beforeEach || []).includes(cancelLeftoverSpeakModeWorkBeforeTest), 'global beforeEach (logs what it stops)');
    assert.true((QUnit.config.globalHooks.afterEach || []).includes(cancelLeftoverSpeakModeWork), 'global afterEach');
  });
});

module('Unit | Helper | speak-mode leftovers before-test log', function(hooks) {
  setupTest(hooks);

  test('the before-test cancel logs what it stopped, and nothing when there was nothing', function(assert) {
    assert.expect(6);
    const current = QUnit.config.current;
    const testName = `${current.module.name}: ${current.testName}`;
    // Anything already pending (an earlier test's leftovers reaching this test's setup) is counted too.
    const before = sync.pending_message_timers.size + capabilities.pending_fullscreen_checks.size;
    const realWarn = console.warn; // eslint-disable-line no-console
    const warned = [];
    console.warn = function(message) { warned.push(String(message)); }; // eslint-disable-line no-console
    let first, second;
    try {
      sync.message('1_77', 'end_follows'); // no connection: the first send is a no-op, one re-send is left pending
      capabilities.fullscreen(false); // one 500 ms check left pending
      first = cancelLeftoverSpeakModeWorkBeforeTest();
      second = cancelLeftoverSpeakModeWorkBeforeTest();
    } finally {
      console.warn = realWarn; // eslint-disable-line no-console
    }
    assert.strictEqual(first, before + 2, 'counted the pending re-send and the pending fullscreen check');
    assert.strictEqual(sync.pending_message_timers.size + capabilities.pending_fullscreen_checks.size, 0, 'nothing left pending');
    assert.strictEqual(warned.length, 1, 'one log line, for the call that stopped something');
    assert.true((warned[0] || '').startsWith(`[late-speak-work] ${before + 2} piece(s) of an earlier test's speak-mode work cancelled before: `), warned[0]);
    assert.true((warned[0] || '').endsWith(`cancelled before: ${testName}`), 'names the test it ran before: ' + warned[0]);
    assert.strictEqual(second, 0, 'nothing pending the second time');
  });
});
