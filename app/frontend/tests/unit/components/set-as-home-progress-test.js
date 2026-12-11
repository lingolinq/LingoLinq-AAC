import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { setupTest } from '../../helpers';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';
import LingoLinq from 'frontend/app';
import editManager from 'frontend/utils/edit_manager';
import modal from 'frontend/utils/modal';

/* THE SET-AS-HOME DIALOG'S "MAKE A NEW COPY" SHOWS ITS PROGRESS AND ITS OUTCOME (#1102 unit B,
 * docs/task-management/2026-12-05_copy-unification-refresh.md). The copy showed a bare "Copying boards..." line; the
 * dialog now shows the server's measured percent (editManager.copy_board opts.on_progress, as the copying window does).
 * Closed while the copy runs (Cancel stays enabled), the dialog still reports how it ended: the home-board message on
 * success, the failure message on failure, where both used to be silent. */
module('Unit | Component | set-as-home copy progress and outcome', function(hooks) {
  setupTest(hooks);
  hooks.afterEach(function() { restoreStubs(); });

  function dialog(owner, opts) {
    opts = opts || {};
    var t = { closes: [], successes: [], errors: [], progress: null, pending: RSVP.defer() };
    stub(LingoLinq.store, 'findRecord', function(type, id) {
      return RSVP.resolve(EmberObject.create({ id: id, global_id: '1_1', user_name: 'example', preferences: {} }));
    });
    stub(editManager, 'copy_board', function(board, decision, user, mp, lib, owner_, disconnect, copy_opts) {
      t.progress = copy_opts && copy_opts.on_progress;
      return t.pending.promise;
    });
    stub(modal, 'success', function(m) { t.successes.push(m); });
    stub(modal, 'error', function(m) { t.errors.push(m); });
    t.comp = owner.factoryFor('component:set-as-home').create({
      appState: EmberObject.create({ sessionUser: EmberObject.create({ id: 'self', global_id: '1_1', user_name: 'example', supervisees: [], managed_orgs: [], known_supervisees: [] }), label_locale: 'en' }),
      stashes: { get: function() { return null; } },
      modal: { getSettingsFor: function() { return null; }, close: function(res) { t.closes.push(res); } },
      persistence: EmberObject.create({ online: false, auto_sync: false }),
      model: { board: EmberObject.create({ id: '1_9', key: 'example/two', user_name: 'example' }) }
    });
    return t;
  }
  function settle() { return new RSVP.Promise(function(r) { setTimeout(r, 0); }); }

  test('Make a New Copy shows the measured percent; none until the server measures one', async function(assert) {
    var t = dialog(this.owner);
    t.comp.send('copy_as_home');
    await settle();
    assert.strictEqual(typeof t.progress, 'function', 'asks copy_board for progress');
    assert.strictEqual(t.comp.get('copy_percent'), null, 'no figure before the server has one');
    t.progress(null);
    assert.strictEqual(t.comp.get('copy_percent'), null);
    t.progress(42.5);
    assert.strictEqual(t.comp.get('copy_percent'), 42.5);
    t.pending.resolve(EmberObject.create({ id: '1_99' }));
    await settle();
    assert.deepEqual(t.successes, [], 'still open: the opener says it, not the dialog');
    t.comp.destroy();
  });

  test('closed while copying, then the copy finishes: the dialog says the home board is set', async function(assert) {
    var t = dialog(this.owner);
    t.comp.send('copy_as_home');
    await settle();
    t.comp.destroy();
    t.progress(50);
    t.pending.resolve(EmberObject.create({ id: '1_99' }));
    await settle();
    assert.deepEqual(t.successes, ["Great! This is now the user's home board!"]);
    assert.deepEqual(t.closes, [], 'nothing sent to the closed dialog');
  });

  test('closed while copying, then the copy fails: the failure is shown', async function(assert) {
    var t = dialog(this.owner);
    t.comp.send('copy_as_home');
    await settle();
    t.comp.destroy();
    t.pending.reject('nope');
    await settle();
    assert.deepEqual(t.errors, ['Home board update failed unexpectedly']);
  });
});

module('Unit | Controller | user/board-detail and board-actions say the home board is set', function(hooks) {
  setupTest(hooks);
  hooks.afterEach(function() { restoreStubs(); });

  test("board-detail's Set as Home Board: the home-board message once the dialog sets it; nothing when closed", async function(assert) {
    var successes = [];
    var result = { updated: true };
    stub(modal, 'open', function() { return RSVP.resolve(result); });
    stub(modal, 'success', function(m) { successes.push(m); });
    var ctrl = this.owner.lookup('controller:user/board-detail');
    ctrl._blocked_on_device_copy = function() { return false; };
    ctrl._close_options_menu = function() { };
    ctrl.set('model', EmberObject.create({ id: '1_9', key: 'example/two' }));
    ctrl.send('set_as_home');
    await new RSVP.Promise(function(r) { setTimeout(r, 0); });
    assert.deepEqual(successes, ["Great! This is now the user's home board!"]);
    result = undefined;
    ctrl.send('set_as_home');
    await new RSVP.Promise(function(r) { setTimeout(r, 0); });
    assert.strictEqual(successes.length, 1, 'closed without setting: no message');
  });

  test("Board Actions' Set as Home Board: the home-board message once the dialog sets it", async function(assert) {
    var successes = [];
    stub(modal, 'open', function() { return RSVP.resolve({ updated: true }); });
    stub(modal, 'success', function(m) { successes.push(m); });
    // The component takes its model from the modal service's settings for 'modals/board-actions' (board-actions.js init).
    var board = EmberObject.create({ id: '1_9', key: 'example/two' });
    var comp = this.owner.factoryFor('component:board-actions').create({ modal: { getSettingsFor: function() { return { board: board }; } } });
    comp.send('set_as_home');
    await new RSVP.Promise(function(r) { setTimeout(r, 0); });
    assert.deepEqual(successes, ["Great! This is now the user's home board!"]);
    comp.destroy();
  });
});
