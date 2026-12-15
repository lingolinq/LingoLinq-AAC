import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { setupTest } from '../../helpers';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';
import LingoLinq from 'frontend/app';
import editManager from 'frontend/utils/edit_manager';
import { copy_or_reuse_as_home, findExistingUserCopy } from 'frontend/utils/board-copy';

/* THE SIGN-UP COPY FOLLOW'S OPTIONS (P11 round 2, docs/task-management/2026-12-13_start-talking-at-once.md).
   - `strict` lookup: only "not found" means there is no copy; a failed lookup (offline, a server error) is passed on,
     so the follow asks again instead of making a second copy (L1). Without it, as before: any failure resolves null.
   - `fresh`: a sign-up job that ended in an error left a half-made copy; it is not reused (L2). */
module('Unit | Utility | board-copy strict lookup and fresh copy', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    var t = this.t = { copies: 0, lookups: 0, answer: null };
    this.saved_store = LingoLinq.store;
    LingoLinq.store = this.owner.lookup('service:store');
    stub(editManager, 'copy_board', function() { t.copies++; return RSVP.resolve(EmberObject.create({ id: '1_99', key: 'aiden/vocal-flair-60_1' })); });
    this.starter = EmberObject.create({ id: '1_60', key: 'lingolinq/vocal-flair-60' });
    this.user = EmberObject.create({ user_name: 'aiden', preferences: {}, pending_signup_copies: {}, save: function() { return RSVP.resolve(this); } });
    stub(LingoLinq.store, 'findRecord', function() { t.lookups++; return t.answer(); });
  });
  hooks.afterEach(function() {
    restoreStubs();
    LingoLinq.store = this.saved_store;
  });

  var offline = function() { return RSVP.reject({ offline: true, error: 'not online' }); };
  var server_down = function() { return RSVP.reject({ errors: [{ status: 502 }] }); };
  var not_found = function() { return RSVP.reject({ status: 404 }); };

  test('findExistingUserCopy strict: a failed lookup rejects; "not found" is still null', async function(assert) {
    var t = this.t;
    t.answer = offline;
    var err = await findExistingUserCopy(this.starter, this.user, { strict: true }).then(function() { return 'resolved'; }, function(e) { return e; });
    assert.deepEqual(err, { offline: true, error: 'not online' }, 'offline is passed on');
    t.answer = server_down;
    err = await findExistingUserCopy(this.starter, this.user, { strict: true }).then(function() { return 'resolved'; }, function(e) { return e; });
    assert.deepEqual(err, { errors: [{ status: 502 }] }, 'a server error is passed on');
    t.answer = not_found;
    assert.strictEqual(await findExistingUserCopy(this.starter, this.user, { strict: true }), null, 'not found: no copy');
  });

  test('findExistingUserCopy without strict: unchanged, any failure is null', async function(assert) {
    this.t.answer = offline;
    assert.strictEqual(await findExistingUserCopy(this.starter, this.user), null);
  });

  test('copy_or_reuse_as_home strict_lookup: a failed lookup rejects with lookup_failed and copies nothing', async function(assert) {
    var t = this.t;
    t.answer = server_down;
    var err = await copy_or_reuse_as_home(this.starter, this.user, 'en', { strict_lookup: true }).then(function() { return 'resolved'; }, function(e) { return e; });
    assert.true(!!err.lookup_failed, 'lookup_failed');
    assert.strictEqual(t.copies, 0, 'no second copy');
    t.answer = not_found;
    await copy_or_reuse_as_home(this.starter, this.user, 'en', { strict_lookup: true });
    assert.strictEqual(t.copies, 1, 'no copy found: copied, as before');
  });

  test('copy_or_reuse_as_home without strict_lookup: a failed lookup copies, as before', async function(assert) {
    this.t.answer = server_down;
    await copy_or_reuse_as_home(this.starter, this.user, 'en');
    assert.strictEqual(this.t.copies, 1);
  });

  test('copy_or_reuse_as_home fresh: copies without looking for (or reusing) the half-made copy', async function(assert) {
    var t = this.t;
    var half = EmberObject.create({ id: '1_61', key: 'aiden/vocal-flair-60', parent_board_id: '1_60' });
    t.answer = function() { return RSVP.resolve(half); };
    var home = await copy_or_reuse_as_home(this.starter, this.user, 'en', { fresh: true, strict_lookup: true });
    assert.strictEqual(t.lookups, 0, 'not looked up');
    assert.strictEqual(t.copies, 1, 'a fresh copy');
    assert.strictEqual(home.get('id'), '1_99');
  });
});
