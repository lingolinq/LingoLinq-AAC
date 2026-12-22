import { module, test } from 'qunit';
import { setupTest } from 'frontend/tests/helpers';
import { waitUntil } from '@ember/test-helpers';
import sync from 'frontend/utils/sync';

/*
 * sync.message (utils/sync.js) sends a partner message now and re-sends it 9 more times, 500 ms apart: 10 sends over
 * about 4.5 s. Leaving speak mode starts it (sync.end_follows, from services/app-state.js), so a test that ended speak
 * mode left those re-sends running through the next tests, where they went out on whatever connection the later test
 * had set up. The test harness cancels the re-sends still pending when a test ends (tests/test-helper.js, global
 * beforeEach and afterEach, sync.cancel_pending_messages); production never calls it.
 * Tests 1 and 2 run in order (QUnit keeps a module's order); test 2 fails, with a message, if test 1 did not run first.
 * Test 3 stands alone. A fake connection is set on sync.con (a data property), counting what goes out; the module's
 * after hook puts the old one back. setupTest gives each test a live app, since sync.send reads the app state
 * (sync.same_user).
 * Task log: docs/task-management/2026-11-29_ember-post-test-pause.md.
 */
module('Unit | Utility | sync.message re-sends stop with the test that started them', function(hooks) {
  let sent = [];
  let previousCon;
  let sentAtEndOfFirst = null;
  setupTest(hooks);
  hooks.before(function() {
    previousCon = sync.con;
    sync.con = { subscriptions: { subscriptions: [{ user_id: '1_77', ws_user_id: 'ws-1_77', send: function(message) { sent.push(message); } }] } };
  });
  hooks.after(function() {
    sync.con = previousCon;
  });

  test('a test that sends a partner message', async function(assert) {
    sync.message('1_77', 'end_follows');
    await new Promise(function(resolve) { setTimeout(resolve, 50); });
    assert.strictEqual(sent.length, 1, 'the first send went out');
    sentAtEndOfFirst = sent.length;
  });

  test("the next test does not receive that test's re-sends", async function(assert) {
    assert.notStrictEqual(sentAtEndOfFirst, null, "the earlier test ran first (run the whole module, not this test alone; a reused browser tab runs a previously failed test first, QUnit's reorder, until a green run or sessionStorage.clear())");
    await new Promise(function(resolve) { setTimeout(resolve, 700); });
    assert.strictEqual(sent.length, sentAtEndOfFirst, 'no re-send from the earlier test went out during this one');
  });

  test('a cancel after a re-send stops the rest', async function(assert) {
    const start = sent.length;
    sync.message('1_77', 'end_follows');
    // Sends at 0 and about 500 ms; the next is due about 500 ms after that. Cancel as soon as the second has gone out (a
    // send waits on an async digest) rather than at a fixed time. waitUntil's timeout adds up its nominal poll intervals,
    // not wall-clock time, so on a slow runner this fails with its message or on the exact count, never passes wrongly.
    await waitUntil(function() { return sent.length >= start + 2; }, { timeout: 900, timeoutMessage: 'the first re-send never went out' });
    assert.strictEqual(sent.length, start + 2, 'the first send and one re-send went out');
    assert.strictEqual(sync.pending_message_timers.size, 1, 'only the next re-send is pending (each one removes itself when it runs)');
    sync.cancel_pending_messages();
    await new Promise(function(resolve) { setTimeout(resolve, 800); });
    assert.strictEqual(sent.length, start + 2, 'no re-send after the cancel');
  });
});
