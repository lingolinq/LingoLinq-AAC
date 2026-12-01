import { module, test } from 'qunit';
import { setupTest } from 'frontend/tests/helpers';
import capabilities from 'frontend/utils/capabilities';

/*
 * capabilities.fullscreen (utils/capabilities.js) settles its promise from a 500 ms check. Leaving speak mode calls
 * fullscreen(false) and, when it settles, calls doProcessButtons (services/app-state.js), which re-processes the
 * buttons of the controller it captured unless that controller is gone. The late-work probe counted 8,398 late runs of
 * that check's timer on develop's main shard, 15,063 with the 100 ms post-test pause (how many of them reached
 * processButtons was not measured). The test harness cancels the checks still pending when a test ends
 * (tests/test-helper.js, global beforeEach and afterEach, capabilities.cancel_pending_fullscreen_checks); production
 * never calls it. Tests 1 and 2 run in order (QUnit keeps a module's order); test 2 fails, with a message, if test 1 did
 * not run first. Tests 3 and 4 stand alone.
 * Task log: docs/task-management/2026-11-29_ember-post-test-pause.md.
 */
module('Unit | Utility | capabilities.fullscreen checks stop with the test that started them', function(hooks) {
  setupTest(hooks);
  let settledDuring = null;
  let firstTestRan = false;

  test('a test that leaves full screen', function(assert) {
    const before = capabilities.pending_fullscreen_checks.size;
    capabilities.fullscreen(false).then(function() { settledDuring = 'resolved'; }, function() { settledDuring = 'rejected'; });
    assert.strictEqual(capabilities.pending_fullscreen_checks.size, before + 1, 'the check is tracked while it is pending');
    assert.strictEqual(settledDuring, null, 'the check is still pending when this test ends');
    firstTestRan = true;
  });

  test("the next test does not run that test's fullscreen follow-up", async function(assert) {
    assert.true(firstTestRan, "the earlier test ran first (run the whole module, not this test alone; a reused browser tab runs a previously failed test first, QUnit's reorder, until a green run or sessionStorage.clear())");
    await new Promise(function(resolve) { setTimeout(resolve, 700); });
    assert.strictEqual(settledDuring, null, "the earlier test's fullscreen check did not settle during this one");
  });

  test('a check that settles within its own test leaves the pending set', async function(assert) {
    const before = capabilities.pending_fullscreen_checks.size;
    let settled = null;
    capabilities.fullscreen(false).then(function() { settled = 'resolved'; }, function() { settled = 'rejected'; });
    await new Promise(function(resolve) { setTimeout(resolve, 700); });
    assert.notStrictEqual(settled, null, 'the check settled after its 500 ms');
    assert.strictEqual(capabilities.pending_fullscreen_checks.size, before, 'and took itself out of the pending set');
  });

  test('the enable branch is tracked and cancelled too', async function(assert) {
    assert.expect(1);
    // window.full_screen is an optional native-shell hook (never set in this repo); capabilities.fullscreen uses it
    // before the browser API when present, which keeps requestFullscreen (it rejects without a user gesture) out of
    // the test while still reaching the shared tracking code.
    const previous = window.full_screen;
    window.full_screen = function() { return false; };
    let settled = null;
    try {
      capabilities.fullscreen(true).then(function() { settled = 'resolved'; }, function() { settled = 'rejected'; });
      capabilities.cancel_pending_fullscreen_checks();
      await new Promise(function(resolve) { setTimeout(resolve, 700); });
      assert.strictEqual(settled, null, 'the cancelled check never settled');
    } finally {
      window.full_screen = previous;
    }
  });
});
