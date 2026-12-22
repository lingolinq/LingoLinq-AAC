import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { setupTest } from '../../helpers';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';
import LingoLinq from 'frontend/app';
import editManager from 'frontend/utils/edit_manager';
import modal from 'frontend/utils/modal';

/* THE SET-AS-HOME DIALOG SAVES THE NEW HOME BOARD ON THE DEVICE (#1312).
 *
 * A home board is on the device only after a sync saves it. The picker, the Boards page and Basic's Assign mode start
 * that sync when the save resolves (utils/home_board.js#sync_after_home_change, #1034, #1268). This dialog, opened
 * from a board's page (controllers/user/board-detail.js#set_as_home) or Board Actions (components/board-actions.js),
 * saved or copied the home board and started none, so it arrived only with the server's sync stamp minutes later.
 * The sync starts where the save or copy resolves, even if the dialog was closed meanwhile (Cancel stays enabled while
 * it works), and only for the signed-in person's own home board, under 'self' or their real id. */
module('Unit | Component | set-as-home starts the home-board sync', function(hooks) {
  setupTest(hooks);
  hooks.afterEach(function() { restoreStubs(); });

  var HOME_SYNC = ['self', null, null, 'home_board_changed'];

  function dialog(owner, opts) {
    opts = opts || {};
    var t = { syncs: [], closes: [], saved: [] };
    var me = EmberObject.create({ id: opts.sessionId || 'self', global_id: '1_1', user_name: 'example', supervisees: [], managed_orgs: [],
      known_supervisees: [{ id: '1_2', user_name: 'kid' }] });
    var kid = EmberObject.create({ id: '1_2', global_id: '1_2', user_name: 'kid', preferences: {} });
    t.pending = opts.pending ? RSVP.defer() : null;
    var finish = function(user) {
      if(t.pending) { return t.pending.promise; }
      return opts.fail ? RSVP.reject('nope') : RSVP.resolve(user);
    };
    stub(LingoLinq.store, 'findRecord', function(type, id) {
      var u = (id === '1_2') ? kid : EmberObject.create({ id: id, global_id: '1_1', user_name: 'example', preferences: {} });
      u.save = function() { t.saved.push(id); return finish(u); };
      return RSVP.resolve(u);
    });
    stub(editManager, 'copy_board', function(board, decision, user) { t.saved.push('copy:' + user.get('id')); return finish(user); });
    t.comp = owner.factoryFor('component:set-as-home').create({
      appState: EmberObject.create({ sessionUser: me, label_locale: 'en' }),
      stashes: { get: function() { return null; } },
      modal: { getSettingsFor: function() { return null; }, close: function(res) { t.closes.push(res); } },
      persistence: EmberObject.create({ online: true, auto_sync: true,
        local_db_is_current_user: function() { return true; },
        sync: function() { t.syncs.push(Array.prototype.slice.call(arguments)); return RSVP.resolve(); } }),
      model: { board: EmberObject.create({ id: '1_9', key: 'example/two', user_name: 'example' }), user_id: opts.userId }
    });
    return t;
  }
  function settle() { return new RSVP.Promise(function(r) { setTimeout(r, 0); }); }

  test('your own board, set as home: one home-board sync, and the dialog says it started it', async function(assert) {
    var t = dialog(this.owner);
    t.comp.send('set_as_home');
    await settle();
    assert.deepEqual(t.syncs, [HOME_SYNC]);
    assert.deepEqual(t.closes, [{ updated: true, synced: true }]);
    t.comp.destroy();
  });

  test('copied as your home board: one home-board sync', async function(assert) {
    var t = dialog(this.owner);
    t.comp.send('copy_as_home');
    await settle();
    assert.deepEqual(t.saved, ['copy:self']);
    assert.deepEqual(t.syncs, [HOME_SYNC]);
    assert.deepEqual(t.closes, [{ updated: true, synced: true }]);
    t.comp.destroy();
  });

  test('you under your real id while the session user is keyed self: still one sync', async function(assert) {
    var t = dialog(this.owner, { userId: '1_1', sessionId: 'self' });
    t.comp.send('set_as_home');
    await settle();
    assert.deepEqual(t.syncs, [HOME_SYNC]);
    t.comp.destroy();
  });

  // Updated with Traci's approval (2026-12-06, #1102 unit B): a dialog closed mid-copy now reports how the copy ended,
  // so the home-board message is stubbed and asserted; the existing assertions are unchanged.
  test('closed before the save finishes: the sync still starts, and nothing is sent to the closed dialog', async function(assert) {
    var successes = [];
    stub(modal, 'success', function(m) { successes.push(m); });
    var t = dialog(this.owner, { pending: true });
    t.comp.send('copy_as_home');
    await settle();
    t.comp.destroy();
    await settle();
    t.pending.resolve(EmberObject.create({ id: 'self' }));
    await settle();
    assert.deepEqual(t.syncs, [HOME_SYNC], 'synced');
    assert.deepEqual(t.closes, [], 'no late close of whatever modal is open by then');
    assert.deepEqual(successes, ["Great! This is now the user's home board!"], 'says the home board is set');
  });

  test("a supervisee's home board: no sync of yours, by set or by copy", async function(assert) {
    var a = dialog(this.owner, { userId: '1_2' });
    a.comp.send('set_as_home');
    await settle();
    assert.deepEqual(a.syncs, [], 'set');
    assert.deepEqual(a.closes, [{ updated: true, synced: false }]);
    a.comp.destroy();
    restoreStubs();
    var b = dialog(this.owner, { userId: '1_2' });
    b.comp.send('copy_as_home');
    await settle();
    assert.deepEqual(b.syncs, [], 'copy');
    b.comp.destroy();
  });

  test('no sync while the save is pending, and none after it fails', async function(assert) {
    var t = dialog(this.owner, { pending: true });
    t.comp.send('set_as_home');
    await settle();
    assert.deepEqual(t.syncs, [], 'not before it resolves');
    t.pending.reject('nope');
    await settle();
    assert.deepEqual(t.syncs, [], 'not after a failure');
    assert.deepEqual(t.comp.get('status'), { errored: true });
    t.comp.destroy();
  });
});
