import { module, test } from 'qunit';
import RSVP from 'rsvp';
import { setupTest } from 'frontend/tests/helpers';
import { queryLog } from 'frontend/tests/helpers/ember_helper';

/* #1399 section 1: the Basic page showed "Failed to save board" after a save that worked.
 *
 * The Basic page loads a board by its address (findRecord('board', '<user>/<key>');
 * routes/user/board-alt.js), and serializers/application.js keeps that address as the record's
 * id. The session's background board cache (utils/board_detail_cache.js _push_board_to_store)
 * later pushes the same board under its numeric id, so the store holds two records for one board.
 * The save response carries the numeric id; Ember Data tries to move the address record to it and
 * throws in didCommit ("that id is already in use"), so board.save() rejects after the server
 * saved. Reproduced on dev 2026-11-29: the numeric push came from the root-only tree ingest about
 * 6 s after load, before the edit.
 */
module('Unit | Serializer | board saved by its address', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    this.store = this.owner.lookup('service:store');
    queryLog.fixtures = [];
  });

  function expect_put(id, response) {
    queryLog.defineFixture({
      method: 'PUT',
      type: 'board',
      compare: function(s) { return (s.id || (s.get && s.get('id'))) == id; },
      response: RSVP.resolve(response)
    });
  }

  test('saves when the background cache also holds the board under its numeric id', async function(assert) {
    var store = this.store;
    var by_key = store.push({ data: { id: 'example/winter', type: 'board', attributes: { key: 'example/winter', name: 'Winter', _actual_id: '1_10' } } });
    store.push(store.normalize('board', { id: '1_10', key: 'example/winter', name: 'Winter' }));
    expect_put('example/winter', { board: { id: '1_10', key: 'example/winter', name: 'Winter 2' } });

    by_key.set('name', 'Winter 2');
    var error = null;
    try { await by_key.save(); } catch(e) { error = e; }

    assert.strictEqual(error, null, 'the save resolves: ' + (error && (error.message || error)));
    assert.strictEqual(by_key.get('name'), 'Winter 2', 'the saved values are on the record the page holds');
  });

  test('a second save in the same visit also resolves', async function(assert) {
    var store = this.store;
    var by_key = store.push({ data: { id: 'example/spring', type: 'board', attributes: { key: 'example/spring', name: 'Spring', _actual_id: '1_11' } } });
    store.push(store.normalize('board', { id: '1_11', key: 'example/spring', name: 'Spring' }));
    expect_put(by_key.id, { board: { id: '1_11', key: 'example/spring', name: 'Spring 2' } });
    by_key.set('name', 'Spring 2');
    await by_key.save().catch(function() {});
    expect_put(by_key.id, { board: { id: '1_11', key: 'example/spring', name: 'Spring 3' } });
    by_key.set('name', 'Spring 3');
    var error = null;
    try { await by_key.save(); } catch(e) { error = e; }
    assert.strictEqual(error, null, 'the second save resolves: ' + (error && (error.message || error)));
  });

  test('a board loaded by its address with no other copy still saves', async function(assert) {
    var store = this.store;
    var by_key = store.push({ data: { id: 'example/summer', type: 'board', attributes: { key: 'example/summer', name: 'Summer', _actual_id: '1_12' } } });
    expect_put('example/summer', { board: { id: '1_12', key: 'example/summer', name: 'Summer 2' } });
    by_key.set('name', 'Summer 2');
    var error = null;
    try { await by_key.save(); } catch(e) { error = e; }
    assert.strictEqual(error, null, 'the save resolves');
    assert.strictEqual(by_key.get('name'), 'Summer 2');
  });
});
