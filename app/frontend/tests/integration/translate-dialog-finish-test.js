import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, settled, click, waitUntil } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import * as QUnit from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import modal from 'frontend/utils/modal';
import editManager from 'frontend/utils/edit_manager';
import app_state from 'frontend/utils/app_state';
import progress_tracker from 'frontend/utils/progress_tracker';
import { persistenceTarget } from 'frontend/tests/helpers/service-stub';

/*
 * What happens when a board translation's background job ends. The dialogs and the modal service are real;
 * the server replies and the job's progress events are stubbed (track_cb is the job's progress callback).
 */
QUnit.module('Integration | translate dialog, when the job ends', function(hooks) {
  setupRenderingTest(hooks);
  var saved = [], track_cb, posts, svc;
  var swap = function(o, k, f) { saved.push([o, k, o[k]]); o[k] = f; };
  var FINISHED = { status: 'finished', finished_at: 'x', result: { translated: true } };

  hooks.beforeEach(function() {
    track_cb = null;
    posts = [];
    svc = this.owner.lookup('service:modal');
    svc.set('currentTemplate', null);
    ['last_template', '_component_based_template', 'last_promise', 'last_any_template'].forEach(function(k) { swap(modal, k, null); });
    swap(modal, 'settings_for', {});
    swap(modal, 'controller_for', {});
    swap(modal, 'route', {});
    swap(modal, '_getService', function() { return svc; });
    swap(modal, 'flash', function(text, type, below, sticky) { if (sticky) { svc.flash(text, type, below, sticky); } });
    swap(modal, 'success', function() {});
    swap(editManager, 'controller', null);
    swap(persistenceTarget(), 'ajax', function(url) {
      posts.push(url);
      if (/users\/self\/translate/.test(url)) { return RSVP.resolve({ translations: { cat: 'gato', Animals: 'Animales' } }); }
      return RSVP.resolve({ progress: { status_url: '/x' } });
    });
    swap(progress_tracker, 'track', function(p, cb) { track_cb = cb; return 1; });
    app_state.set('board_translate_in_progress', false);
  });
  hooks.afterEach(function() {
    while (saved.length) { var s = saved.pop(); s[0][s[1]] = s[2]; }
    app_state.set('board_translate_in_progress', false);
    app_state.set('edit_mode', false);
    svc.set('flashMessage', null);
  });

  var make_board = function() {
    var board = EmberObject.create({
      id: '1_5', global_id: '1_5', key: 'example/source', name: 'Animals', locale: 'en', reloads: 0,
      permissions: { edit: true },
      button_set: EmberObject.create({ buttons: [{ id: 1, label: 'cat', board_id: '1_5', board_key: 'example/source', depth: 0 }] })
    });
    board.load_button_set = function() { return RSVP.resolve(board.button_set); };
    board.reload = function() { board.reloads++; return RSVP.resolve(board); };
    return board;
  };
  var open_button_set = function(board) {
    return modal.open('button-set', { board: board, copy: board, button_set: board.get('button_set'), locale: 'es', source_locale: 'en', default_language: true });
  };
  var save = async function() {
    await settled();
    await waitUntil(function() {
      var input = document.querySelector('.md-translate-row:not(.md-translate-row--board) input');
      return input && input.value === 'gato';
    }, { timeout: 5000 });
    await click('.md-modal-btn--save');
    await waitUntil(function() { return track_cb; });
  };
  var finish = async function(event) { track_cb(event || FINISHED); await settled(); };
  // translation-select is created, not rendered; `gone` destroys it the way the next dialog replacing it does.
  var make_select = function(owner, board, extra) {
    var select = owner.factoryFor('component:translation-select').create();
    select.reopen(extra || {});
    select.set('model', { board: board });
    select.set('translate_locale', 'es');
    return select;
  };
  var start_translation = async function(owner, board) {
    var select = make_select(owner, board);
    select.send('translate');
    select.destroy();
    await save();
  };

  QUnit.test('a finished translation tells its caller, and takes its banner down', async function(assert) {
    var result = 'PENDING';
    await render(hbs`<ModalContainer />`);
    open_button_set(make_board()).then(function(r) { result = r; }, function(r) { result = { rejected: r }; });
    await save();
    assert.ok(svc.get('flashMessage'), 'the banner is up while the job runs');
    await finish();
    assert.deepEqual(result, { translated: true });
    assert.notOk(svc.get('flashMessage'), 'the banner is down');
    assert.strictEqual(svc.get('currentTemplate'), null, 'the dialog is closed');
    assert.false(modal.is_open(), 'no dialog counts as open, so scanning and the keyboard work again');
  });

  QUnit.test('a failed translation keeps the dialog open with its error', async function(assert) {
    await render(hbs`<ModalContainer />`);
    open_button_set(make_board()).then(null, function() {});
    await save();
    await finish({ status: 'errored' });
    assert.strictEqual(svc.get('currentTemplate'), 'button-set');
    assert.dom('.md-modal-btn--save').includesText('Error');
    assert.false(app_state.get('board_translate_in_progress'));
    assert.notOk(svc.get('flashMessage'), 'the banner is down');
  });

  QUnit.test('a dialog closed while the job runs does not leave Translate blocked', async function(assert) {
    await render(hbs`<ModalContainer />`);
    open_button_set(make_board()).then(null, function() {});
    await save();
    await click('.md-modal-btn--cancel');
    assert.true(app_state.get('board_translate_in_progress'), 'the job is still running');
    await finish();
    assert.false(app_state.get('board_translate_in_progress'));
    assert.notOk(svc.get('flashMessage'), 'the banner is down');
  });

  QUnit.test('Start Translation reloads the board once it is done', async function(assert) {
    var board = make_board();
    await render(hbs`<ModalContainer />`);
    await start_translation(this.owner, board);
    var before = app_state.get('board_reload_key');
    await finish();
    assert.strictEqual(board.reloads, 1);
    assert.notStrictEqual(app_state.get('board_reload_key'), before, 'the board on screen is told to refresh');
  });

  var edit_mode = function(state) {
    app_state.set('edit_mode', true);
    swap(editManager, 'controller', EmberObject.create(Object.assign({ noUndo: true, edit_session_has_changes: function() { return true; } }, state)));
  };

  [{ noUndo: false }, { board_recolored: true }, { borders_matched: true }].forEach(function(state) {
    QUnit.test('unsaved edits stop a translation before it starts: ' + Object.keys(state)[0], async function(assert) {
      var select = make_select(this.owner, make_board());
      var flashes = [];
      swap(modal, 'flash', function(text) { flashes.push(text); });
      edit_mode(state);
      select.send('translate');
      select.send('switch_language');
      await settled();
      assert.strictEqual(svc.get('currentTemplate'), null, 'no translate dialog');
      assert.deepEqual(posts, [], 'nothing sent to the server');
      assert.strictEqual(flashes.length, 2, 'the user is told why, both times');
    });
  });

  QUnit.test('Switch to Existing Translation refreshes the board each time, in edit mode too', async function(assert) {
    assert.expect(8); // four for each of the two rounds
    var board = make_board();
    edit_mode();
    for (var round = 1; round <= 2; round++) {
      var result = 'PENDING';
      modal.open('translation-select', { board: board }).then(function(r) { result = r; }, function(r) { result = { rejected: r }; });
      track_cb = null;
      var select = make_select(this.owner, board);
      select.send('switch_language');
      await waitUntil(function() { return track_cb; });
      var before = app_state.get('board_reload_key');
      await finish();
      assert.deepEqual(result, { switched: true }, 'round ' + round);
      assert.strictEqual(board.reloads, round);
      assert.notStrictEqual(app_state.get('board_reload_key'), before, 'the board on screen is told to refresh');
      assert.notOk(svc.get('flashMessage'), 'the banner is down');
    }
  });

  QUnit.test('edits made while the job runs are not refreshed over', async function(assert) {
    var board = make_board();
    edit_mode();
    var select = make_select(this.owner, board);
    select.send('switch_language');
    await waitUntil(function() { return track_cb; });
    var before = app_state.get('board_reload_key');
    editManager.controller.set('noUndo', false);
    await finish();
    assert.strictEqual(app_state.get('board_reload_key'), before);
  });

  QUnit.test('Translate a Copy leaves the translate dialog open for review', async function(assert) {
    var board = make_board();
    var copy = EmberObject.create({ id: '1_99', key: 'example/copy', reload: function() { return RSVP.resolve(); } });
    var copied = RSVP.defer();
    swap(editManager, 'copy_board', function() { return copied.promise; });
    await render(hbs`<ModalContainer />`);
    var select = make_select(this.owner, board, {
      appState: EmberObject.create({
        currentUser: EmberObject.create({ id: 'self' }),
        controller: {
          // what controllers/application.js copy_board does once there is a decision
          copy_board: function(d) {
            return modal.open('copying-board', { board: board, action: d.action, user: d.user, translate_locale: d.translate_locale, default_locale: d.default_locale });
          }
        }
      }),
      // production Ember ignores set() on a destroyed object, where the test build asserts
      set: function() { return (this.isDestroyed || this.isDestroying) ? undefined : this._super.apply(this, arguments); }
    });
    select.send('translate_copy');
    select.destroy();
    await settled();
    assert.strictEqual(svc.get('currentTemplate'), 'copying-board');
    copied.resolve(copy);
    await waitUntil(function() { return svc.get('currentTemplate') !== 'copying-board'; });
    await settled();
    assert.strictEqual(svc.get('currentTemplate'), 'button-set');
    assert.strictEqual(posts.filter(function(url) { return /\/boards\/.*\/translate/.test(url); }).length, 0, 'nothing is translated before the review is saved');
  });
});
