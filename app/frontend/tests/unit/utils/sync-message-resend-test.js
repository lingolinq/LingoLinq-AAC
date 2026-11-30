import { module, test } from 'qunit';
import { setupTest } from 'frontend/tests/helpers';
import sync from 'frontend/utils/sync';

/*
 * sync.message (utils/sync.js) sends a partner message now and re-sends it 9 more times, 500 ms apart: about 4.5 s
 * of sends. Leaving speak mode starts it (sync.end_follows, from services/app-state.js), so a test that ended speak
 * mode left those re-sends running through the next tests, where they went out on whatever connection the later test
 * had set up. The per-test cleanup cancels a test's pending re-sends when it ends (tests/test-helper.js, global
 * afterEach, sync.cancel_pending_messages); production never calls it.
 * The two tests run in order (QUnit keeps a module's order). A fake connection is set on sync.con (a data property),
 * counting what goes out; the module's after hook puts the old one back. setupTest gives each test a live app, since
 * sync.send reads the app state (sync.same_user).
 * Task log: docs/task-management/2026-11-29_ember-post-test-pause.md.
 */
module('Unit | Utility | sync.message re-sends stop with the test that started them', function(hooks) {
  let sent = [];
  let previousCon;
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
  });

  test("the next test does not receive that test's re-sends", async function(assert) {
    await new Promise(function(resolve) { setTimeout(resolve, 700); });
    assert.strictEqual(sent.length, 1, 'no re-send from the earlier test went out during this one');
  });
});
