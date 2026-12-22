import { module, test } from 'qunit';
import RSVP from 'rsvp';
import EmberObject from '@ember/object';
import { waitUntil } from '@ember/test-helpers';
import { setupTest } from '../../helpers';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';
import LingoLinq from 'frontend/app';
import editManager from 'frontend/utils/edit_manager';
import progress_tracker from 'frontend/utils/progress_tracker';
import BoardHierarchy from 'frontend/utils/board_hierarchy';

/* THE HOME-BOARD COPY AND SWAP IN THE USER MODEL (docs/task-management/2026-12-07_lessonpix-own-account.md).
 * copy_home_board (board-selection-tool.js:374, application.js:1042) and swap_home_board_images (application.js:1863)
 * passed the raw preferred library. The copy is swapped as the user it is for (User#copy_board_links); the swap is a
 * POST /boards/:id/swap_images, checked against the caller (boards_controller.rb:1081), the session user. A library
 * that user cannot use is refused by the server without a word; the client now copies without a swap, and swaps to 'original'. */
module('Unit | Model | user home-board copy and swap symbol library', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    var t = this.t = { libs: [], swaps: [] };
    // The caller. A record reads it as appState.sessionUser from its injected service:app-state, which the harness
    // has already created (tests/helpers/ember_helper.js), so registering a replacement would be ignored; and setting
    // sessionUser on the live service fires its observers, whose work outlives the test. The swap test gives the
    // record its own appState instead.
    this.lpxCaller = EmberObject.create({ id: 'self', global_id: '1_1', enabled_protected_sources: ['lessonpix'], subscription: {} });
    this.saved_store = LingoLinq.store;
    LingoLinq.store = this.owner.lookup('service:store');
    // The swap request goes through the record's persistence service; answered here, never sent.
    stub(this.owner.lookup('service:persistence'), 'ajax', function(url, opts) { t.swaps.push(opts.data.library); return RSVP.resolve({ progress: { status_url: 'x' } }); });
    var board = EmberObject.create({ id: '1_50', key: 'example/home' });
    board.reload = function() { return RSVP.resolve(board); };
    stub(LingoLinq.store, 'findRecord', function() { return RSVP.resolve(board); });
    stub(editManager, 'copy_board', function(b, decision, u, mp, lib) { t.libs.push(lib); return RSVP.reject('stop here'); });
    stub(BoardHierarchy, 'load_with_button_set', function() { return RSVP.resolve({ selected_board_ids: function() { return ['1_50']; } }); });
    stub(progress_tracker, 'track', function() { return 1; });
  });
  hooks.afterEach(function() {
    restoreStubs();
    LingoLinq.store = this.saved_store;
  });

  function user(store, id, preferred, sources) {
    var payload = { user: { id: id, user_name: 'u' + id.replace(/\D/g, ''), preferences: { preferred_symbols: preferred, home_board: { id: '1_50', key: 'example/home' } },
      subscription: {}, enabled_protected_sources: sources } };
    store.push(store.serializerFor('user').normalizeSingleResponse(store, store.modelFor('user'), payload, id, 'findRecord'));
    return store.peekRecord('user', id);
  }

  test("copy_home_board copies with the owner's usable library", async function(assert) {
    var store = this.owner.lookup('service:store');
    await user(store, '1_61', 'pcs', ['lessonpix']).copy_home_board({ id: '1_50', key: 'example/home' }, true).then(null, function() { });
    await user(store, '1_62', 'lessonpix', ['lessonpix']).copy_home_board({ id: '1_50', key: 'example/home' }, true).then(null, function() { });
    // null is "no swap" (copy_home_board passes a swap library only for a preference other than 'original').
    assert.deepEqual(this.t.libs, [null, 'lessonpix'], 'PCS falls back (no swap) for a LessonPix-only user; LessonPix is kept');
  });

  test("swap_home_board_images asks for a library the session user (the caller) can use", async function(assert) {
    var store = this.owner.lookup('service:store');
    var u = user(store, '1_63', 'pcs', ['lessonpix', 'pcs', 'symbolstix']);
    u.set('home_board_copy', { id: '1_50', at: (new Date()).getTime() });
    stub(u, 'appState', EmberObject.create({ sessionUser: this.lpxCaller }));
    u.swap_home_board_images();
    var t = this.t;
    await waitUntil(function() { return t.swaps.length === 1; }, { timeout: 2000 });
    assert.deepEqual(t.swaps, ['original'], 'the owner has PCS but the caller does not');
  });
});
