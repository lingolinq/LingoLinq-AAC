import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { settled } from '@ember/test-helpers';
import { setupTest } from '../../helpers';
import boardDetailCache from 'frontend/utils/board_detail_cache';
import { persistenceTarget, stubOnPersistence } from '../../helpers/persistence-stub';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';

/* Stage E (docs/task-management/2026-12-12_board-freshness-root-first.md): with a cached copy and an old revisions
 * answer, the Modern board route waits (at most 1 s) for a new answer before serving. A navigation that a newer one
 * replaced during that wait must change nothing: its cache-hit path sets the page's grid source. */
module('Unit | Route | user/board-detail freshness check before serving', function(hooks) {
  setupTest(hooks);
  hooks.beforeEach(function() {
    boardDetailCache.clear();
    var target = persistenceTarget();
    var priorGet = (target && typeof target.get === 'function') ? target.get.bind(target) : null;
    stubOnPersistence('get', function(key) { return key === 'online' ? true : (priorGet ? priorGet(key) : undefined); });
    // Pinned, not read from the test browser: on Data Saver or 2G the real gap is 4 minutes, and the 3-minute answer below
    // would then not be stale (round-2 review N2). A setup stub only; the assertions are unchanged.
    stub(boardDetailCache, 'revisions_gap', function() { return 2 * 60 * 1000; });
  });
  hooks.afterEach(function() {
    boardDetailCache.clear();
    restoreStubs();
  });

  test('a navigation replaced during the wait does not serve; the newer one does', async function(assert) {
    var route = this.owner.lookup('route:user/board-detail');
    boardDetailCache.set({ id: '1_1', key: 'me/a', current_revision: 'r1', buttons: [] });
    boardDetailCache.set({ id: '1_2', key: 'me/b', current_revision: 'r1', buttons: [] });
    var answer;
    stub(boardDetailCache, 'check_revisions', function() { return new RSVP.Promise(function(resolve) { answer = resolve; }); });
    // Both copies older than the last answer, and that answer older than the gap: the case that waits (F5: a copy
    // fetched after the last answer, or a folder hop, does not wait).
    stub(boardDetailCache, 'revisions_answer_age', function() { return 3 * 60 * 1000; });
    stub(boardDetailCache, 'copy_age', function() { return 5 * 60 * 1000; });
    stub(route, 'modelFor', function() { return EmberObject.create({ user_name: 'me' }); });
    var served = [];
    stub(route, '_model_from_cache_or_server', function(params) { served.push(params.boardname); return RSVP.resolve(null); });
    var first = route.model({ boardname: 'a' });
    var second = route.model({ boardname: 'b' });
    assert.deepEqual(served, [], 'neither serves before the answer');
    answer({ checked: true, dropped: [] });
    await RSVP.all([first, second]);
    await settled();
    assert.deepEqual(served, ['b'], 'only the current navigation serves');
  });

  // Round-2 review N2: the route passes its transition on, so a folder hop (from another board page) never waits, even
  // with an old answer and an older copy (F5, the 2026-11-29 rule).
  test('a folder hop serves at once, without waiting for the answer', async function(assert) {
    var route = this.owner.lookup('route:user/board-detail');
    boardDetailCache.set({ id: '1_1', key: 'me/a', current_revision: 'r1', buttons: [] });
    stub(boardDetailCache, 'check_revisions', function() { return new RSVP.Promise(function() { }); });
    stub(boardDetailCache, 'revisions_answer_age', function() { return 3 * 60 * 1000; });
    stub(boardDetailCache, 'copy_age', function() { return 5 * 60 * 1000; });
    stub(route, 'modelFor', function() { return EmberObject.create({ user_name: 'me' }); });
    var served = [];
    stub(route, '_model_from_cache_or_server', function(params) { served.push(params.boardname); return RSVP.resolve(null); });
    var done = route.model({ boardname: 'a' }, { from: { name: 'user.board-detail.index' } });
    assert.deepEqual(served, ['a'], 'served in the same turn: no wait');
    await done;
    await settled();
  });
});

/* The same check on the Basic board route (routes/user/board-alt.js), review N2: arriving from another page with an older
 * cached copy waits for the answer before the copy is served; a folder hop serves at once. The cache copy is real; the
 * revisions timing is stubbed, and the route's offline and set-loading steps are kept out of the way (no set loading for
 * a stand-in owner, revoked_or answered at once). */
module('Unit | Route | user/board-alt freshness check before serving', function(hooks) {
  setupTest(hooks);
  var route, served;
  hooks.beforeEach(function() {
    boardDetailCache.clear();
    boardDetailCache.set({ id: '1_7', key: 'me/board', name: 'B', current_revision: 'r1', grid: { rows: 1, columns: 1, order: [[1]] }, buttons: [{ id: 1, label: 'want' }] });
    stub(boardDetailCache, 'revisions_answer_age', function() { return 3 * 60 * 1000; });
    stub(boardDetailCache, 'copy_age', function() { return 5 * 60 * 1000; });
    stub(boardDetailCache, 'revisions_gap', function() { return 2 * 60 * 1000; });
    stub(boardDetailCache, 'warm_full_tree_if_root_only', function() { });
    served = [];
    var real_serve = boardDetailCache.serve_cached;
    stub(boardDetailCache, 'serve_cached', function(key) { served.push(key); return real_serve.call(boardDetailCache, key); });
    route = this.owner.lookup('route:user/board-alt');
    stub(route, 'paramsFor', function() { return { user_id: 'me' }; });
    stub(route, 'revoked_or', function(data) { return RSVP.resolve(data); });
    this.owner.lookup('route:user').set('owner_stand_in', true);
  });
  hooks.afterEach(function() {
    boardDetailCache.clear();
    restoreStubs();
  });

  test('arriving from another page waits for the answer, then serves the copy', async function(assert) {
    var answer;
    stub(boardDetailCache, 'check_revisions', function() { return new RSVP.Promise(function(resolve) { answer = resolve; }); });
    var model = route.model({ boardname: 'board' }, { from: { name: 'user.index' } });
    assert.deepEqual(served, [], 'nothing served before the answer');
    answer({ checked: true, dropped: [] });
    var record = await model;
    assert.deepEqual(served, ['me/board'], 'served from the cache once the board is confirmed current');
    assert.strictEqual(record.get('key'), 'me/board');
    await settled();
  });

  test('a folder hop serves at once, without waiting for the answer', async function(assert) {
    stub(boardDetailCache, 'check_revisions', function() { return new RSVP.Promise(function() { }); });
    var model = route.model({ boardname: 'board' }, { from: { name: 'user.board-alt.index' } });
    assert.deepEqual(served, ['me/board'], 'served in the same turn: no wait');
    var record = await model;
    assert.strictEqual(record.get('key'), 'me/board');
    await settled();
  });
});
