import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { settled } from '@ember/test-helpers';
import { setupTest } from '../../helpers';
import boardDetailCache from 'frontend/utils/board_detail_cache';
import { signals, timers, QUIET_RETRY_MS } from 'frontend/utils/board_freshness';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';

/* Stage E (docs/task-management/2026-12-12_board-freshness-root-first.md, review finding F8): both board pages start the
 * freshness watcher on entering and stop it on leaving, and tell it which board is on screen and when the page is busy.
 * The cache's change listener and the module's timers are captured here, so a test can send a change and run a retry. */
module('Unit | Route | board pages wire the freshness watcher', function(hooks) {
  setupTest(hooks);
  var listeners, pending, appState;
  hooks.beforeEach(function() {
    boardDetailCache.clear();
    listeners = [];
    pending = [];
    stub(boardDetailCache, 'on_changed', function(fn) {
      listeners.push(fn);
      return function() { listeners = listeners.filter(function(f) { return f !== fn; }); };
    });
    stub(boardDetailCache, 'check_revisions', function() { return RSVP.resolve({ checked: false, dropped: [] }); });
    stub(timers, 'set', function(fn, ms) { pending.push({ fn: fn, ms: ms }); return pending.length; });
    stub(timers, 'clear', function() { });
    stub(signals, 'pressing', function() { return false; });
    stub(signals, 'dialog_open', function() { return false; });
    stub(signals, 'scanning', function() { return false; });
    stub(signals, 'tour_open', function() { return false; });
    appState = this.owner.lookup('service:app-state');
    stub(appState, 'edit_mode', false);
    stub(appState, 'button_list', []);
    stub(appState, 'last_activation', 0);
  });
  hooks.afterEach(function() {
    boardDetailCache.clear();
    restoreStubs();
  });
  function retry() {
    var due = pending.filter(function(t) { return t.ms === QUIET_RETRY_MS; });
    pending = pending.filter(function(t) { return t.ms !== QUIET_RETRY_MS; });
    due.forEach(function(t) { t.fn(); });
  }

  test('Modern: a Quick Phrases sentence holds the update; an address-loaded board is found by its id', function(assert) {
    var route = this.owner.lookup('route:user/board-detail');
    var calls = 0;
    var controller = EmberObject.create({
      model: EmberObject.create({ id: 'example/home', key: 'example/home', _actual_id: '1_7' }),
      edit_mode: false,
      sentence_parts: [{ label: 'hello' }],
      _update_on_screen: function() { calls += 1; }
    });
    stub(route, 'controllerFor', function() { return controller; });
    route.activate();
    assert.strictEqual(listeners.length, 1, 'entering the page starts the watcher');
    listeners[0](['1_7']);
    assert.strictEqual(calls, 0, 'not while sentence_parts holds a sentence (F2)');
    controller.set('sentence_parts', []);
    retry();
    assert.strictEqual(calls, 1, 'fetched once the bar is empty, matched by the numeric id (F6)');
    route.deactivate();
    assert.strictEqual(listeners.length, 0, 'leaving the page stops it');
  });

  test('Modern: the editor holds the update', function(assert) {
    var route = this.owner.lookup('route:user/board-detail');
    var calls = 0;
    var controller = EmberObject.create({
      model: EmberObject.create({ id: '1_7', key: 'example/home' }),
      edit_mode: true,
      sentence_parts: [],
      _update_on_screen: function() { calls += 1; }
    });
    stub(route, 'controllerFor', function() { return controller; });
    route.activate();
    listeners[0](['1_7']);
    assert.strictEqual(calls, 0, 'not in edit mode');
    controller.set('edit_mode', false);
    retry();
    assert.strictEqual(calls, 1, 'after the editor closed');
    route.deactivate();
  });

  test('Basic: a change to the board on screen is reloaded and redrawn at a quiet moment', async function(assert) {
    var route = this.owner.lookup('route:user/board-alt');
    var redraws = 0;
    var record = EmberObject.create({ id: '1_9', key: 'example/basic', served_stale: false, reload: function() { return RSVP.resolve(record); } });
    var board = EmberObject.create({ model: record, processButtons: function() { redraws += 1; } });
    stub(appState, 'controller', EmberObject.create({ board: board }));
    stub(boardDetailCache, 'latest_board', function() { return RSVP.resolve({ board: { id: '1_9', key: 'example/basic', current_revision: 'r2', buttons: [] } }); });
    route.activate();
    assert.strictEqual(listeners.length, 1, 'entering the page starts the watcher');
    listeners[0](['1_9']);
    await settled();
    assert.strictEqual(redraws, 1, 'redrawn from the new version');
    route.deactivate();
    assert.strictEqual(listeners.length, 0, 'leaving the page stops it');
  });
});
