import { module, test } from 'qunit';
import RSVP from 'rsvp';
import EmberObject from '@ember/object';
import { setupTest } from '../../helpers';
import modal from 'frontend/utils/modal';
import boardDetailCache from 'frontend/utils/board_detail_cache';
import { persistenceTarget, stubOnPersistence, chainPersistenceAjax } from '../../helpers/persistence-stub';
import { restoreStubs, stub } from '../../helpers/jasmine';
import utterance from 'frontend/utils/utterance';
import { mark_copy, clear_if_server_answered, blocks_old_copy, blocks_basic_edit, refresh_copy } from 'frontend/utils/old_copy_gate';

/* Review of #1470 (/review-pr, raised to High by its adversarial check, 2026-12-07): Basic had no old-copy write gate, and in
 * Speak Mode it skips its server reload for a fresh or revision-confirmed cache copy, whose name, description and picture can
 * be old for the whole session (current_revision does not hash them). A save sends every attribute and the server overwrites
 * them, so an edit from that copy undoes another person's change. The gate marks the RECORD when a page serves an old cache
 * copy into the store (the cache entry may be gone by the time of the edit: the revisions check drops only the entry), and
 * clears the mark only on a server answer for that record. Offline editing is not gated. */
module('Unit | Utility | old_copy_gate', function(hooks) {
  setupTest(hooks);
  var warnings, online, ajax_answer;
  hooks.beforeEach(function() {
    boardDetailCache.clear();
    warnings = [];
    online = true;
    ajax_answer = function() { return RSVP.resolve({ board: { id: '1_7', key: 'me/board', name: 'Server name', current_revision: 'r1', buttons: [] } }); };
    stub(modal, 'warning', function(text) { warnings.push(text); });
    var target = persistenceTarget();
    var priorGet = (target && typeof target.get === 'function') ? target.get.bind(target) : null;
    stubOnPersistence('get', function(key) { return key === 'online' ? online : (priorGet ? priorGet(key) : undefined); });
    chainPersistenceAjax(function(url) { return /\/api\/v1\/boards\/me\/(board|other)$/.test(url) ? ajax_answer(url) : undefined; });
  });
  hooks.afterEach(function() {
    boardDetailCache.clear();
    restoreStubs();
  });

  // A board record as the page holds it; reload(true) answers like the server (retrieved stamped now) unless told otherwise.
  function record(extra) {
    return EmberObject.create(Object.assign({
      key: 'me/board', id: '1_7', retrieved: 1, reloads: 0,
      reload: function() { this.reloads += 1; this.set('retrieved', Date.now()); return RSVP.resolve(this); }
    }, extra));
  }
  function wait(ms) { return new RSVP.Promise(function(resolve) { setTimeout(resolve, ms); }); }

  test('mark_copy and clear_if_server_answered: only a server answer after the start clears the mark', function(assert) {
    var r = record();
    mark_copy(r, true);
    assert.true(r.get('served_stale'), 'marked');
    clear_if_server_answered(r, Date.now() + 1000);
    assert.true(r.get('served_stale'), 'an answer from before the reload started (a local copy) keeps it');
    r.set('retrieved', Date.now());
    clear_if_server_answered(r, Date.now() - 1000);
    assert.false(r.get('served_stale'), 'a server answer clears it');
    mark_copy(r, false);
    assert.false(r.get('served_stale'), 'a fresh copy served clears it too');
  });

  test('a marked record is refused online with the existing message, and the latest version is fetched', async function(assert) {
    var r = record({ served_stale: true });
    assert.true(blocks_old_copy(r), 'refused');
    assert.deepEqual(warnings, ["Getting the latest version of this board. Try again in a moment."]);
    await wait(20);
    assert.strictEqual(r.reloads, 1, 'the record the page holds was reloaded from the server');
    assert.false(r.get('served_stale'), 'and is current now');
  });

  test('refused even when the cache entry is gone (the revisions check drops only the entry)', function(assert) {
    boardDetailCache.set({ id: '1_7', key: 'me/board', current_revision: 'r1', buttons: [] });
    boardDetailCache.invalidate('me/board');
    assert.true(blocks_old_copy(record({ served_stale: true })), 'the mark is on the record, not on the cache entry');
  });

  test('offline, a marked record is not refused (offline editing works as before)', function(assert) {
    online = false;
    var r = record({ served_stale: true });
    assert.false(blocks_old_copy(r));
    assert.deepEqual(warnings, []);
    assert.strictEqual(r.reloads, 0, 'nothing fetched');
  });

  test('an unmarked record is not refused', function(assert) {
    assert.false(blocks_old_copy(record()));
    assert.false(blocks_old_copy(null), 'nor no record');
    assert.deepEqual(warnings, []);
  });

  test('the refresh writes the server copy to the cache and redraws; a local fallback keeps the mark', async function(assert) {
    var redraws = 0;
    var r = record({ served_stale: true });
    await refresh_copy(r, { redraw: function() { redraws += 1; } });
    assert.false(r.get('served_stale'), 'cleared by the server answer');
    assert.strictEqual((boardDetailCache.peek('me/board') || {}).name, 'Server name', 'the cache holds the server copy');
    assert.false(boardDetailCache.copy_is_old('me/board'), 'fresh, so the next open is not marked again');
    assert.strictEqual(redraws, 1, 'the grid is rebuilt from the reloaded record');
    var local = record({ served_stale: true, reload: function() { return RSVP.resolve(this); } }); // reload(true) fell back to the local copy: retrieved not stamped
    await refresh_copy(local, {});
    assert.true(local.get('served_stale'), 'no server answer for the record: still marked');
  });

  test('a failed cache fetch does not stop the record from being cleared', async function(assert) {
    ajax_answer = function() { return RSVP.reject({ fakeXHR: { status: 503 } }); };
    var r = record({ served_stale: true });
    await refresh_copy(r, {});
    assert.false(r.get('served_stale'), 'the record itself was answered by the server');
  });

  // Adversarial review of the gate code, lows 3 and 4: no write into the next person's cache, and no lock left after a throw.
  test('a sign-out while the refresh runs keeps its answer out of the cache', async function(assert) {
    var release = null;
    ajax_answer = function() { return new RSVP.Promise(function(resolve) { release = function() { resolve({ board: { id: '1_7', key: 'me/board', name: 'Server name', buttons: [] } }); }; }); };
    var done = refresh_copy(record({ served_stale: true }), {});
    await wait(10);
    boardDetailCache.clear(); // sign-out
    release();
    await done;
    assert.strictEqual(boardDetailCache.peek('me/board'), null, 'nothing written after the sign-out');
  });

  test('a reload that throws at once still releases the refresh for that board', async function(assert) {
    var calls = 0;
    var throwing = record({ served_stale: true, reload: function() { calls += 1; throw new Error('unloaded record'); } });
    await refresh_copy(throwing, {});
    await refresh_copy(throwing, {});
    assert.strictEqual(calls, 2, 'the second refresh ran: the lock was released');
    assert.true(throwing.get('served_stale'), 'and the mark stays');
  });

  // The redraw rebuilds the grid from the record, which discards edits not yet saved. A refused Edit can be followed by edit mode
  // before its refresh settles: offline is not gated, so a lost connection lets the next try in.
  function basic_page(r) {
    var board = EmberObject.create({ model: r, redraws: 0, processButtons: function() { this.redraws += 1; } });
    var app = EmberObject.create({ current_route: 'user.board-alt.index', edit_mode: false, controller: EmberObject.create({ board: board }),
      stashes: { get: function() { return 'speak'; } } });
    return { app: app, board: board };
  }

  test('a refresh that lands while the board is being edited does not redraw over the edits', async function(assert) {
    var page = basic_page(record({ served_stale: true }));
    assert.true(blocks_basic_edit(page.app, 'edit', {}), 'refused, and refreshing');
    page.app.set('edit_mode', true);
    await wait(30);
    assert.strictEqual(page.board.redraws, 0, 'the grid being edited is left alone');
  });

  test('a refresh the server did not answer does not redraw; an answered one does', async function(assert) {
    var unanswered = basic_page(record({ key: 'me/other', served_stale: true, reload: function() { return RSVP.reject({ fakeXHR: { status: 0 } }); } }));
    blocks_basic_edit(unanswered.app, 'edit', {});
    var answered = basic_page(record({ served_stale: true }));
    blocks_basic_edit(answered.app, 'edit', {});
    await wait(30);
    assert.strictEqual(unanswered.board.redraws, 0, 'nothing new to draw');
    assert.strictEqual(answered.board.redraws, 1, 'the server copy is drawn');
  });

  test('blocks_basic_edit: only entering edit on the Basic board page', function(assert) {
    var r = record({ served_stale: true });
    var app = function(route, current_mode) {
      return EmberObject.create({
        current_route: route,
        controller: EmberObject.create({ board: EmberObject.create({ model: r, processButtons: function() {} }) }),
        stashes: { get: function(k) { return k === 'current_mode' ? current_mode : null; } }
      });
    };
    assert.true(blocks_basic_edit(app('user.board-alt.index', 'speak'), 'edit', {}), 'entering edit from Speak Mode on Basic');
    assert.false(blocks_basic_edit(app('user.board-alt.index', 'edit'), 'edit', {}), 'leaving edit (Save) is never blocked');
    assert.false(blocks_basic_edit(app('user.board-detail', 'speak'), 'edit', {}), 'Modern has its own gate');
    assert.false(blocks_basic_edit(app('user.board-alt.index', 'speak'), 'speak', {}), 'other modes');
    assert.false(blocks_basic_edit(app('user.board-alt.index', 'speak'), 'edit', { force: true }), 'a forced mode change');
  });
});

// The gate's two call sites outside the route: entering edit mode (every Basic edit entry ends in app-state toggle_mode) and the
// header actions that save the whole board outside edit mode (share, Clear Level Overrides).
module('Unit | Service | app-state + application: Basic old-copy gate', function(hooks) {
  setupTest(hooks);
  var warnings;
  hooks.beforeEach(function() {
    warnings = [];
    stub(modal, 'warning', function(text) { warnings.push(text); });
    var target = persistenceTarget();
    var priorGet = (target && typeof target.get === 'function') ? target.get.bind(target) : null;
    stubOnPersistence('get', function(key) { return key === 'online' ? true : (priorGet ? priorGet(key) : undefined); });
    chainPersistenceAjax(function(url) { return /\/api\/v1\/boards\/me\/board$/.test(url) ? RSVP.reject({ fakeXHR: { status: 503 } }) : undefined; }); // the refresh settles, so its lock does not outlive the test
  });
  hooks.afterEach(function() { restoreStubs(); });

  function marked() {
    return EmberObject.create({ key: 'me/board', id: '1_7', served_stale: true, permissions: { edit: true }, overrides_cleared: 0,
      reload: function() { return RSVP.resolve(this); }, // a local answer: the mark stays
      clear_overrides: function() { this.overrides_cleared += 1; return RSVP.resolve(); },
      load_button_set: function() { return RSVP.resolve({ buttons_for_level: function() { return []; } }); } }); // the application controller's level observer reads it when `board` is set
  }

  test('toggle_mode(edit) on Basic with an old copy is refused before the sentence is cleared', function(assert) {
    assert.expect(3);
    var svc = this.owner.lookup('service:app-state');
    var stashes = this.owner.lookup('service:stashes');
    var cleared = 0;
    stub(utterance, 'clear', function() { cleared += 1; });
    var prior_mode = stashes.get('current_mode');
    stashes.persist('current_mode', 'speak');
    try {
      svc.set('controller', EmberObject.create({ board: EmberObject.create({ model: marked(), processButtons: function() {} }) }));
      svc.set('current_route', 'user.board-alt.index');
      svc.toggle_mode('edit');
      assert.strictEqual(stashes.get('current_mode'), 'speak', 'still in Speak Mode');
      assert.strictEqual(cleared, 0, 'the sentence is kept');
      assert.strictEqual(warnings.length, 1, 'told to try again');
    } finally {
      stashes.persist('current_mode', prior_mode);
    }
  });

  test('share and Clear Level Overrides are refused on an old copy', function(assert) {
    var opened = [];
    stub(modal, 'open', function(name) { opened.push(name); return RSVP.resolve(); });
    var controller = this.owner.lookup('controller:application');
    var r = marked();
    controller.set('board', EmberObject.create({ model: r, processButtons: function() {} }));
    controller.send('shareBoard');
    controller.send('clear_overrides');
    assert.deepEqual(opened, [], 'no share dialog');
    assert.strictEqual(r.overrides_cleared, 0, 'no save');
    assert.strictEqual(warnings.length, 2, 'told to try again, twice');
  });
});

// Leaving Speak Mode on Basic reloads the board from the server (controllers/board/index.js check_for_updated_board); that
// answer clears the mark, so the next Edit is not refused for nothing (adversarial review of the proposal, false refusals).
module('Unit | Controller | board/index: leaving Speak Mode clears the old-copy mark', function(hooks) {
  setupTest(hooks);
  hooks.beforeEach(function() {
    this.owner.unregister('service:app-state');
    this.owner.register('service:app-state', EmberObject.extend({ speak_mode: false, currentBoardState: { reload_token: 1 } }));
    this.owner.unregister('service:persistence');
    this.owner.register('service:persistence', EmberObject.extend({ online: true }));
    this.owner.register('controller:board-old-copy-test', this.owner.resolveRegistration('controller:board/index').extend({ has_rendered_material: true }));
  });

  test('the server answer to the leave-Speak-Mode reload clears the mark; a local answer does not', async function(assert) {
    var controller = this.owner.lookup('controller:board-old-copy-test');
    var answered = EmberObject.create({ served_stale: true, permissions: { view: true },
      reload: function() { this.set('retrieved', Date.now()); return RSVP.resolve(this); } });
    controller.set('model', answered);
    controller.check_for_updated_board();
    await new RSVP.Promise(function(resolve) { setTimeout(resolve, 20); });
    assert.false(answered.get('served_stale'), 'server answer: cleared');
    var local = EmberObject.create({ served_stale: true, retrieved: 1, reloads: 0, permissions: { view: true },
      reload: function() { this.reloads += 1; return RSVP.resolve(this); } });
    controller.set('model', local); // before the new token: the observer may also run on its own, and must find this board
    controller.set('appState.currentBoardState', { reload_token: 2 });
    controller.check_for_updated_board();
    await new RSVP.Promise(function(resolve) { setTimeout(resolve, 20); });
    assert.ok(local.reloads >= 1, 'the leave-Speak-Mode reload ran');
    assert.true(local.get('served_stale'), 'a local answer keeps it');
  });
});
