import { module, test } from 'qunit';
import RSVP from 'rsvp';
import boardDetailCache from 'frontend/utils/board_detail_cache';
import { is_set_entry, wait_for_set } from 'frontend/utils/board_set_entry';
import { setupTest } from '../../helpers';
import { chainPersistenceAjax, persistenceTarget, stubOnPersistence } from '../../helpers/persistence-stub';
import { restoreStubs, stub } from '../../helpers/jasmine';
import { waitUntil } from '@ember/test-helpers';
import capabilities from 'frontend/utils/capabilities';

/* Stage C of the board cache work (docs/task-management/2026-12-04_basic-save-board-cache.md, requirement 1):
 * entering a top board (from a page that is not a board, or on a fresh load) waits until the whole set is in the
 * cache, within a time budget; moving between boards does not wait. A set counts as loaded only once every page of
 * GET /api/v1/boards/:key/tree?offset=N has arrived, and only while each of its boards is still usable. */
module('Unit | Utility | board_set_entry', function(hooks) {
  setupTest(hooks);

  var pages, requests, online;
  hooks.beforeEach(function() {
    boardDetailCache.clear();
    requests = [];
    online = true;
    // A set of a root and four sub-boards, served two sub-boards per page.
    pages = {
      0: { root: { board: { id: '1_1', key: 'ex/home', current_revision: 'h', buttons: [] } },
        descendants: [{ board: { id: '1_2', key: 'ex/food', buttons: [] } }, { board: { id: '1_3', key: 'ex/drinks', buttons: [] } }], next_offset: 2 },
      2: { descendants: [{ board: { id: '1_4', key: 'ex/feelings', buttons: [] } }, { board: { id: '1_5', key: 'ex/places', buttons: [] } }] }
    };
    var target = persistenceTarget();
    var priorGet = (target && typeof target.get === 'function') ? target.get.bind(target) : null;
    stubOnPersistence('get', function(key) {
      if (key === 'online') { return online; }
      return priorGet ? priorGet(key) : undefined;
    });
    chainPersistenceAjax(function(url) {
      var m = url.match(/\/api\/v1\/boards\/ex\/home\/tree\?offset=(\d+)/);
      if (m) { requests.push(Number(m[1])); return RSVP.resolve(pages[Number(m[1])]); }
      return undefined;
    });
  });
  hooks.afterEach(function() {
    boardDetailCache.clear();
    restoreStubs();
  });

  test('is_set_entry: a fresh load or a page that is not a board is an entry; a board page is not', function(assert) {
    assert.true(is_set_entry(null), 'no transition');
    assert.true(is_set_entry({ from: null }), 'first page of the app');
    assert.true(is_set_entry({ from: { name: 'user.index' } }), 'from the home page');
    assert.true(is_set_entry({ from: { name: 'index' } }), 'from the dashboard');
    assert.false(is_set_entry({ from: { name: 'user.board-detail.index' } }), 'a Modern folder tap');
    assert.false(is_set_entry({ from: { name: 'user.board-detail.edit' } }), 'leaving Modern edit');
    assert.false(is_set_entry({ from: { name: 'user.board-alt.index' } }), 'a Basic folder tap');
    assert.false(is_set_entry({ from: { name: 'board.index' } }), 'the legacy board page');
  });

  test('wait_for_set waits for every page, then the set counts as loaded', async function(assert) {
    assert.expect(8);
    var result = await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 5000 });
    assert.true(result.complete, 'complete');
    assert.deepEqual(requests, [0, 2], 'both pages, in order');
    ['ex/home', 'ex/food', 'ex/drinks', 'ex/feelings', 'ex/places'].forEach(function(k) {
      assert.ok(boardDetailCache.get(k), k + ' is cached');
    });
    assert.true(boardDetailCache.set_loaded('ex/home'), 'set_loaded');
  });

  test('a loaded set needs no request the next time', async function(assert) {
    await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 5000 });
    requests = [];
    var result = await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 5000 });
    assert.true(result.complete);
    assert.deepEqual(requests, [], 'nothing fetched');
  });

  test('after one load, a missing board is fetched on its own and the entry does not wait for it', async function(assert) {
    await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 5000 });
    boardDetailCache.invalidate('ex/feelings');
    assert.false(boardDetailCache.set_loaded('ex/home'), 'no longer loaded');
    requests = [];
    var shows = [];
    var release;
    chainPersistenceAjax(function(url) {
      if (/\/api\/v1\/boards\/ex\/feelings$/.test(url)) {
        shows.push(url);
        return new RSVP.Promise(function(resolve) { release = function() { resolve({ board: { id: '1_4', key: 'ex/feelings', buttons: [] } }); }; });
      }
      return undefined;
    });
    var result = await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 5000 });
    assert.false(result.complete, 'answered before the board is back: no hold');
    assert.deepEqual(requests, [], 'no tree pages fetched again');
    assert.strictEqual(shows.length, 1, 'only the missing board is fetched');
    release();
    await waitUntil(function() { return !!boardDetailCache.get('ex/feelings'); }, { timeout: 2000 });
    assert.true(boardDetailCache.set_loaded('ex/home'), 'loaded again once it arrives');
  });

  test('a set that stopped at the page limit does not hold the next entry', async function(assert) {
    pages = {};
    for (var i = 0; i < 12; i++) {
      pages[i] = { descendants: [{ board: { id: '2_' + i, key: 'ex/p' + i, buttons: [] } }], next_offset: i + 1 };
    }
    pages[0].root = { board: { id: '1_1', key: 'ex/home', buttons: [] } };
    await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 5000 });
    assert.strictEqual(requests.length, 10, 'stopped at 10 pages');
    requests = [];
    var started = Date.now();
    var result = await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 5000 });
    assert.false(result.complete);
    assert.deepEqual(requests, [], 'no second attempt on entry');
    assert.ok(Date.now() - started < 1000, 'answered at once');
  });

  test('phones and tablets load at most 5 pages of a set', async function(assert) {
    stub(capabilities, 'mobile', true);
    pages = {};
    for (var i = 0; i < 8; i++) {
      pages[i] = { descendants: [{ board: { id: '2_' + i, key: 'ex/p' + i, buttons: [] } }], next_offset: i + 1 };
    }
    pages[0].root = { board: { id: '1_1', key: 'ex/home', buttons: [] } };
    await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 5000 });
    assert.strictEqual(requests.length, 5, '5 pages');
  });

  test('a set load after a failed page starts again from the first page', async function(assert) {
    var failed_once = false;
    chainPersistenceAjax(function(url) {
      if (/tree\?offset=2/.test(url) && !failed_once) { failed_once = true; requests.push(2); return RSVP.reject({ fakeXHR: { status: 503 } }); }
      return undefined;
    });
    var first = await boardDetailCache.load_set('ex/home');
    assert.false(first.complete, 'the first attempt failed on page 2');
    requests = [];
    var second = await boardDetailCache.load_set('ex/home');
    assert.deepEqual(requests, [0, 2], 'from the first page, not from page 2');
    assert.true(second.complete);
  });

  test('the budget ends the wait; the loading carries on', async function(assert) {
    var release;
    pages[2] = null;
    chainPersistenceAjax(function(url) {
      if (/tree\?offset=2/.test(url)) {
        requests.push(2);
        return new RSVP.Promise(function(resolve) { release = function() { resolve({ descendants: [{ board: { id: '1_4', key: 'ex/feelings', buttons: [] } }, { board: { id: '1_5', key: 'ex/places', buttons: [] } }] }); }; });
      }
      return undefined;
    });
    var result = await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 50 });
    assert.false(result.complete, 'not complete yet');
    assert.true(result.timed_out, 'the budget ran out');
    assert.ok(boardDetailCache.get('ex/food'), 'the first page is in');
    release();
    var later = await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 5000 });
    assert.true(later.complete, 'the same loading finished');
    assert.ok(boardDetailCache.get('ex/places'), 'the last page arrived');
  });

  test('offline, no wait and no request', async function(assert) {
    online = false;
    var result = await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 5000 });
    assert.false(result.complete);
    assert.deepEqual(requests, []);
  });
});
