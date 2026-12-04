import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import boardDetailCache from 'frontend/utils/board_detail_cache';
import { setupTest } from '../../helpers';

/* invalidate_board drops every cache entry a board can be found under: its address (key), its id (which is the
 * address when the board was loaded by address) and its numeric id (global_id / _actual_id, models/board.js:203-207).
 * Two entries can exist for one board when they were stored from different payloads, so each identity is dropped,
 * not just the first match. */
module('Unit | Utility | board_detail_cache invalidate_board', function(hooks) {
  setupTest(hooks);
  hooks.beforeEach(function() { boardDetailCache.clear(); });
  hooks.afterEach(function() { boardDetailCache.clear(); });

  test('drops a record\'s entries under its address and its numeric id, and nothing else', function(assert) {
    boardDetailCache.set({ id: '1_20', key: 'example/apples', buttons: [] });
    // A second, diverged entry: stored by address only, so it is not the same entry as the one above.
    boardDetailCache.set({ id: 'example/apples-copy', key: 'example/apples-old', buttons: [] });
    boardDetailCache.set({ id: '1_99', key: 'example/other', buttons: [] });
    var record = EmberObject.create({ id: 'example/apples', key: 'example/apples', _actual_id: '1_20', global_id: '1_20' });

    boardDetailCache.invalidate_board(record);

    assert.strictEqual(boardDetailCache.peek('example/apples'), null, 'gone by address');
    assert.strictEqual(boardDetailCache.peek('1_20'), null, 'gone by numeric id');
    assert.ok(boardDetailCache.peek('example/other'), 'an unrelated board stays');
    assert.ok(boardDetailCache.peek('1_99'), 'an unrelated board stays by id too');
    assert.ok(boardDetailCache.peek('example/apples-old'), 'an entry matching none of its identities stays');
  });

  test('a board loaded by address also loses the entry only its numeric id reaches', function(assert) {
    // Loaded by address, so id and key are both the address. A second entry, stored under the old address before a
    // rename, is reachable only through the numeric id (global_id / _actual_id).
    boardDetailCache.set({ id: '1_20', key: 'example/apples-before-rename', buttons: [] });
    boardDetailCache.set({ id: '1_77', key: 'example/apples', buttons: [] });
    var record = EmberObject.create({ id: 'example/apples', key: 'example/apples', _actual_id: '1_20', global_id: '1_20' });

    boardDetailCache.invalidate_board(record);

    assert.strictEqual(boardDetailCache.peek('example/apples'), null, 'the entry under its address is gone');
    assert.strictEqual(boardDetailCache.peek('1_20'), null, 'the entry only its numeric id reaches is gone');
  });

  test('drops diverged entries for the key and the numeric id', function(assert) {
    boardDetailCache.set({ id: '1_20', key: 'example/apples-renamed', buttons: [] });
    boardDetailCache.set({ id: '1_21', key: 'example/apples', buttons: [] });

    boardDetailCache.invalidate_board({ id: '1_20', key: 'example/apples' });

    assert.strictEqual(boardDetailCache.peek('1_20'), null, 'the entry found by id is gone');
    assert.strictEqual(boardDetailCache.peek('example/apples'), null, 'the entry found by key is gone');
  });

  test('ignores an empty reference', function(assert) {
    boardDetailCache.set({ id: '1_99', key: 'example/other', buttons: [] });
    boardDetailCache.invalidate_board(null);
    boardDetailCache.invalidate_board({});
    assert.ok(boardDetailCache.peek('example/other'), 'nothing is dropped');
  });
});
