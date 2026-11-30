import { module, test } from 'qunit';
import { setupTest } from 'frontend/tests/helpers';
import capabilities from 'frontend/utils/capabilities';

/*
 * capabilities.fullscreen (utils/capabilities.js) settles its promise from a 500 ms check. Leaving speak mode calls
 * fullscreen(false) and, when it settles, re-processes the buttons of the controller it captured
 * (services/app-state.js, doProcessButtons). A test that ended speak mode therefore had the previous test's controller
 * re-process its buttons during a later test: the late-work probe counted 8,398 such runs on develop's main shard,
 * 15,063 with the 100 ms post-test pause. The per-test cleanup cancels a test's pending checks when it ends
 * (tests/test-helper.js, global afterEach, capabilities.cancel_pending_fullscreen_checks); production never calls it.
 * The two tests run in order (QUnit keeps a module's order).
 * Task log: docs/task-management/2026-11-29_ember-post-test-pause.md.
 */
module('Unit | Utility | capabilities.fullscreen checks stop with the test that started them', function(hooks) {
  setupTest(hooks);
  let settledDuring = null;

  test('a test that leaves full screen', function(assert) {
    capabilities.fullscreen(false).then(function() { settledDuring = 'resolved'; }, function() { settledDuring = 'rejected'; });
    assert.strictEqual(settledDuring, null, 'the check is still pending when this test ends');
  });

  test("the next test does not run that test's fullscreen follow-up", async function(assert) {
    await new Promise(function(resolve) { setTimeout(resolve, 700); });
    assert.strictEqual(settledDuring, null, "the earlier test's fullscreen check did not settle during this one");
  });
});
