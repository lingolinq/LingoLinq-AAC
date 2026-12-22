import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { setupTest } from '../../helpers';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';
import LingoLinq from 'frontend/app';
import editManager from 'frontend/utils/edit_manager';
import progress_tracker from 'frontend/utils/progress_tracker';
import { copy_or_reuse_as_home, wait_for_signup_copy } from 'frontend/utils/board-copy';
import { assignStarterBoardAsHome } from 'frontend/utils/assign-vocal-flair-home';

/* A HOME-BOARD COPY WAITS FOR THE SIGNUP COPY OF THE SAME BOARD (#1143).
 *
 * Signup queues a copy job for each library board (lib/user_board_provisioner.rb). Making one of those boards the
 * home board while its job ran made a second copy: each side checked, found nothing, and copied. The server now says
 * which signup copies are still running (user.pending_signup_copies, lib/signup_copies.rb); the home-board helpers
 * wait for that board's copy, then reuse it. A timeout, an error or a missing job copies as before; the poll is
 * always stopped. The tracker is stubbed (progress_tracker.track), so each test decides when the job ends. */
module('Unit | Utility | a home-board copy waits for the signup copy', function(hooks) {
  setupTest(hooks);
  var STATUS = 'http://example.com/api/v1/progress/1_1_abc';

  hooks.beforeEach(function() {
    var t = this.t = { tracked: [], untracked: [], copies: 0, lookups: 0, callback: null };
    this.saved_store = LingoLinq.store;
    LingoLinq.store = this.owner.lookup('service:store');
    stub(progress_tracker, 'track', function(progress, callback) { t.tracked.push(progress.status_url); t.callback = callback; return 7; });
    stub(progress_tracker, 'untrack', function(id) { t.untracked.push(id); });
    stub(editManager, 'copy_board', function() { t.copies++; return RSVP.resolve(EmberObject.create({ id: '1_99', key: 'aiden/vocal-flair-60_1' })); });
    this.starter = EmberObject.create({ id: '1_60', key: 'lingolinq/vocal-flair-60' });
    // The signup job's copy: found by its key and confirmed by its lineage once the job has made it.
    this.signupCopy = EmberObject.create({ id: '1_61', key: 'aiden/vocal-flair-60', parent_board_id: '1_60' });
    var starter = this.starter, signupCopy = this.signupCopy;
    t.copyExists = false;
    stub(LingoLinq.store, 'findRecord', function(type, key) {
      if (key === 'lingolinq/vocal-flair-60') { return RSVP.resolve(starter); }
      t.lookups++;
      return t.copyExists ? RSVP.resolve(signupCopy) : RSVP.reject({ status: 404 });
    });
  });
  hooks.afterEach(function() {
    restoreStubs();
    LingoLinq.store = this.saved_store;
  });

  function user(pending) {
    return EmberObject.create({ user_name: 'aiden', preferences: {}, pending_signup_copies: pending,
      save: function() { return RSVP.resolve(this); } });
  }
  function settle() { return new RSVP.Promise(function(r) { setTimeout(r, 0); }); }

  test('Start talking now / Pick this Board: nothing is copied until the signup copy finishes, then it is reused', async function(assert) {
    var t = this.t;
    var u = user({ 'lingolinq/vocal-flair-60': STATUS });
    var done = copy_or_reuse_as_home(this.starter, u, null);
    await settle();
    assert.deepEqual(t.tracked, [STATUS], 'watching the signup copy');
    assert.strictEqual(t.lookups, 0, 'not looked up yet');
    assert.strictEqual(t.copies, 0, 'not copied');
    t.callback({ status: 'started' });
    await settle();
    assert.strictEqual(t.copies, 0, 'still waiting while it runs');
    t.copyExists = true;
    t.callback({ status: 'finished', finished_at: '2026-12-05T00:00:00Z' });
    var home = await done;
    assert.strictEqual(home, this.signupCopy, 'the signup copy is the home board');
    assert.strictEqual(t.copies, 0, 'no second copy');
    assert.deepEqual(t.untracked, [7], 'the poll is stopped');
    assert.strictEqual(u.get('preferences.home_board.key'), 'aiden/vocal-flair-60');
  });

  test("the tour's pick-for-me (assignStarterBoardAsHome) waits the same way", async function(assert) {
    var t = this.t;
    var u = user({ 'lingolinq/vocal-flair-60': STATUS });
    var assigned = null;
    var done = assignStarterBoardAsHome(u, { onSuccess: function(home) { assigned = home; } });
    await settle();
    assert.deepEqual(t.tracked, [STATUS]);
    assert.strictEqual(t.lookups, 0, 'not looked up yet');
    t.copyExists = true;
    t.callback({ status: 'finished', finished_at: '2026-12-05T00:00:00Z' });
    await done;
    assert.strictEqual(assigned, this.signupCopy);
    assert.strictEqual(t.copies, 0, 'no second copy');
  });

  test('an errored or vanished signup job: carries on and copies as before', async function(assert) {
    var t = this.t;
    var done = copy_or_reuse_as_home(this.starter, user({ 'lingolinq/vocal-flair-60': STATUS }), null);
    await settle();
    t.callback({ status: 'errored', sub_status: 'server_unresponsive' });
    await done;
    assert.strictEqual(t.copies, 1, 'copied');
    assert.deepEqual(t.untracked, [7], 'the poll is stopped');
  });

  test('past the bound: stops polling and carries on', async function(assert) {
    var t = this.t;
    await wait_for_signup_copy(this.starter, user({ 'lingolinq/vocal-flair-60': STATUS }), { timeout: 5 });
    assert.deepEqual(t.tracked, [STATUS]);
    assert.deepEqual(t.untracked, [7], 'the poll is stopped');
  });

  test('cancelled while waiting: rejects as cancelled and copies nothing', async function(assert) {
    var t = this.t;
    var cancelled = false;
    var done = copy_or_reuse_as_home(this.starter, user({ 'lingolinq/vocal-flair-60': STATUS }), null, { isCancelled: function() { return cancelled; } });
    await settle();
    cancelled = true;
    t.callback({ status: 'started' });
    var res = await done.then(function() { return 'resolved'; }, function(err) { return err; });
    assert.true(!!(res && res.cancelled), 'cancelled');
    assert.strictEqual(t.copies, 0, 'nothing copied');
    assert.deepEqual(t.untracked, [7], 'the poll is stopped');
  });

  test('a board with no signup copy pending does not wait', async function(assert) {
    var t = this.t;
    await copy_or_reuse_as_home(this.starter, user({ 'lingolinq/quick-core-60': STATUS }), null);
    assert.deepEqual(t.tracked, [], 'no wait for another board');
    assert.strictEqual(t.copies, 1);
    await copy_or_reuse_as_home(this.starter, user(undefined), null);
    assert.deepEqual(t.tracked, [], 'no wait when the field is absent');
  });
});
