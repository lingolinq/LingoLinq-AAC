import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import { setupTest } from '../../helpers';
import LingoLinq from 'frontend/app';
import boardDetailCache from 'frontend/utils/board_detail_cache';

/* After a board-set copy, the server relinks the affected boards and utils/edit_manager.js (copy_board's done_callback,
 * :2805) calls reload_including_all_downstream with their ids. It marks the store and device copies for reload; the
 * in-memory board cache must drop its copies too, or the next open on either page pushes the pre-copy links back over
 * the reloaded record (routes/user/board-alt.js:43-46, routes/user/board-detail.js:145-146). */
module('Unit | Model | board reload_including_all_downstream drops the board cache copies', function(hooks) {
  setupTest(hooks);
  hooks.beforeEach(function() { boardDetailCache.clear(); });
  hooks.afterEach(function() { boardDetailCache.clear(); });

  test('every affected board and the board itself leave the cache; other boards stay', function(assert) {
    boardDetailCache.set({ id: '1_1', key: 'example/home', buttons: [] });
    boardDetailCache.set({ id: '1_2', key: 'example/food', buttons: [] });
    boardDetailCache.set({ id: '1_99', key: 'example/other', buttons: [] });
    var original = LingoLinq.store.peekAll;
    LingoLinq.store.peekAll = function() { return []; };
    try {
      var board = EmberObject.create({
        id: '1_1',
        appState: EmberObject.create({ board_reloads: null }),
        persistence: { find: function() { return Promise.resolve(); } }
      });
      var fn = this.owner.lookup('service:store').createRecord('board').reload_including_all_downstream;
      fn.call(board, ['1_2']);
    } finally {
      LingoLinq.store.peekAll = original;
    }
    assert.strictEqual(boardDetailCache.peek('1_2'), null, 'the relinked board is gone');
    assert.strictEqual(boardDetailCache.peek('example/food'), null, 'by address too');
    assert.strictEqual(boardDetailCache.peek('1_1'), null, 'the copied board itself is gone (its id is added to the list, models/board.js:1156-1158)');
    assert.ok(boardDetailCache.peek('example/other'), 'an unrelated board stays cached');
  });
});
