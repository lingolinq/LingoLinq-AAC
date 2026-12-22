import { module, test } from 'qunit';
import RSVP from 'rsvp';
import EmberObject, { get as emberGet } from '@ember/object';
import { settled } from '@ember/test-helpers';
import { setupTest } from '../../helpers';
import boardDetailCache from 'frontend/utils/board_detail_cache';
import editManager from 'frontend/utils/edit_manager';
import Button from 'frontend/utils/button';
import { restoreStubs, stub } from '../../helpers/jasmine';
import { update_on_screen } from 'frontend/utils/old_copy_gate';

/* Stage E round-2 review, N1 (docs/task-management/2026-12-12_board-freshness-root-first.md, session 4): when the Basic
 * board on screen changed on the server, the update fetches the new version and changes NOTHING on screen until the
 * quiet moment. Before the fix the record was reloaded when the answer landed and only the redraw waited: the old grid's
 * cells then spoke the new record's words (editManager.find_button reads the record's buttons) and the old-copy mark was
 * cleared, so an edit on the still-old grid went through. The record here is loaded by its address (id 'me/board', the
 * numeric id in _actual_id), as Basic loads boards by URL. Its reload stands in for the server reload the old code made. */
var OLD = { id: 'me/board', _actual_id: '1_7', key: 'me/board', name: 'Board', current_revision: 'r1',
  grid: { rows: 1, columns: 1, order: [[1]] }, buttons: [{ id: 1, label: 'want' }] };
var NEW = { id: '1_7', key: 'me/board', name: 'Board', current_revision: 'r2',
  grid: { rows: 1, columns: 1, order: [[1]] }, buttons: [{ id: 1, label: 'need' }] };

module('Unit | Utility | old_copy_gate: the Basic board on screen changes only at the quiet moment', function(hooks) {
  setupTest(hooks);
  var store, record, page, appState, reloads;
  hooks.beforeEach(function() {
    boardDetailCache.clear();
    reloads = 0;
    store = this.owner.lookup('service:store');
    record = store.push(store.normalize('board', JSON.parse(JSON.stringify(OLD))));
    record.set('served_stale', true); // opened from an old cache copy (routes/user/board-alt.js mark_copy)
    stub(record, 'reload', function() {
      reloads += 1;
      store.push(store.normalize('board', Object.assign(JSON.parse(JSON.stringify(NEW)), { id: 'me/board', _actual_id: '1_7', retrieved: Date.now() })));
      return RSVP.resolve(record);
    });
    // The Basic page: its board/index controller draws the grid (ordered_buttons, rebuilt only by processButtons).
    page = EmberObject.create({ model: record, redraws: 0, ordered_buttons: [[{ id: 1, label: 'want', load_image: function() { } }]],
      processButtons: function() { this.redraws += 1; } });
    appState = EmberObject.create({ edit_mode: false, controller: EmberObject.create({ board: page }) });
    stub(editManager, '_controller', page); // the backing slot of editManager.controller (an accessor)
    // find_button builds the Speak Mode record's buttons with editManager.Button, which only editManager.setup assigns;
    // set it here so this module does not depend on an earlier test having run setup.
    stub(editManager, 'Button', Button);
    stub(boardDetailCache, 'latest_board', function() { return RSVP.resolve({ board: JSON.parse(JSON.stringify(NEW)) }); });
  });
  hooks.afterEach(function() {
    boardDetailCache.clear();
    restoreStubs();
  });
  function label() { var b = editManager.find_button(1); return b && b.label; }

  test('the answer changes nothing on screen; the quiet moment writes the record, clears the mark and redraws', async function(assert) {
    var held = [];
    await update_on_screen(appState, function(apply) { held.push(apply); }, store);
    await settled();
    assert.strictEqual(held.length, 1, 'the new version was fetched and its apply step handed to the quiet moment');
    assert.strictEqual(record.get('current_revision'), 'r1', 'the record on screen is unchanged when the answer lands');
    assert.strictEqual(label(), 'want', 'a tap on the old grid still speaks the old word');
    assert.true(record.get('served_stale'), 'and the old-copy mark stays, so an edit on the old grid is still refused');
    assert.strictEqual(page.redraws, 0, 'not redrawn');
    assert.strictEqual(reloads, 0, 'the record is not reloaded');
    assert.strictEqual((boardDetailCache.peek('me/board') || {}).current_revision, 'r2', 'the cache holds the new version for the next open');
    held[0]();
    assert.strictEqual(record.get('current_revision'), 'r2', 'at the quiet moment the record on screen holds the new version');
    assert.strictEqual(record.get('id'), 'me/board', 'written into the record on screen, by its own id');
    assert.strictEqual(label(), 'need', 'the new word');
    assert.false(record.get('served_stale'), 'the mark is cleared');
    assert.strictEqual(page.redraws, 1, 'and the grid is redrawn, in the same step');
  });

  test('an apply step for a board no longer on screen writes nothing', async function(assert) {
    var held = [];
    await update_on_screen(appState, function(apply) { held.push(apply); }, store);
    await settled();
    appState.set('controller', EmberObject.create({ board: EmberObject.create({ model: null }) }));
    held[0]();
    assert.strictEqual(record.get('current_revision'), 'r1', 'the record is left alone');
    assert.true(record.get('served_stale'), 'still marked');
    assert.strictEqual(page.redraws, 0, 'not redrawn');
  });

  /* Round-3 review F-A: in Speak Mode the redraw renders fast_html only and leaves ordered_buttons as it was, and
   * find_button takes the cell from ordered_buttons (only the label, vocalization and condensed items come from the
   * record), so a tap after the update played the old sound and opened the old folder. */
  test('Speak Mode: after the quiet moment a tap uses the new sound and folder, not the old grid cell', async function(assert) {
    appState.set('speak_mode', true);
    page.set('ordered_buttons', [[{ id: 1, label: 'want', sound_id: 's_old', load_board: { key: 'me/old' }, load_image: function() { } }]]);
    page.processButtons = function() { this.redraws += 1; this.get('model').set('fast_html', { html: 'grid' }); }; // the Speak Mode render
    stub(boardDetailCache, 'latest_board', function() {
      return RSVP.resolve({ board: Object.assign(JSON.parse(JSON.stringify(NEW)), { buttons: [{ id: 1, label: 'need', sound_id: 's_new', load_board: { key: 'me/new' } }] }) });
    });
    var held = [];
    await update_on_screen(appState, function(apply) { held.push(apply); }, store);
    await settled();
    var before = editManager.find_button(1) || {};
    assert.strictEqual(emberGet(before, 'sound_id'), 's_old', 'before the quiet moment a tap plays the old sound');
    assert.strictEqual(emberGet(before, 'load_board.key'), 'me/old', 'and opens the old folder');
    held[0]();
    var after = editManager.find_button(1) || {};
    assert.strictEqual(page.redraws, 1, 'redrawn at the quiet moment');
    assert.strictEqual(emberGet(after, 'label'), 'need', 'the new word');
    assert.strictEqual(emberGet(after, 'sound_id'), 's_new', 'the new sound');
    assert.strictEqual(emberGet(after, 'load_board.key'), 'me/new', 'the new folder');
  });

  test('a sign-out between the answer and the quiet moment leaves the cache and the record unchanged', async function(assert) {
    var held = [];
    await update_on_screen(appState, function(apply) { held.push(apply); }, store);
    await settled();
    assert.strictEqual(held.length, 1, 'the apply step was handed to the quiet moment');
    boardDetailCache.clear(); // sign-out: a new cache generation
    held[0]();
    assert.notOk(boardDetailCache.peek('me/board'), 'nothing is written back into the cache');
    assert.strictEqual(record.get('current_revision'), 'r1', 'the record on screen is unchanged');
    assert.true(record.get('served_stale'), 'still marked');
    assert.strictEqual(page.redraws, 0, 'not redrawn');
  });

  test('two updates in a row make one fetch', async function(assert) {
    var fetches = 0;
    var answer = RSVP.defer();
    stub(boardDetailCache, 'latest_board', function() { fetches += 1; return answer.promise; });
    var held = [];
    var first = update_on_screen(appState, function(apply) { held.push(apply); }, store);
    var second = update_on_screen(appState, function(apply) { held.push(apply); }, store);
    answer.resolve({ board: JSON.parse(JSON.stringify(NEW)) });
    await RSVP.all([first, second]);
    await settled();
    assert.strictEqual(fetches, 1, 'one fetch');
    assert.strictEqual(held.length, 1, 'one apply step');
  });
});
