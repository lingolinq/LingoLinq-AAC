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
    var started = performance.now();
    var result = await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 5000 });
    assert.ok(performance.now() - started < 1000, 'answered at once');
    assert.true(result.refreshing, 'the missing board is on its way in the background');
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

  // A1 (adversarial review of the review fixes): Modern starts its own background warm on every entry whose root is
  // not cached (routes/user/board-detail.js requestTree, then warmFullTreeInBackground), so the "already tried" mark
  // has to hold while that warm is in flight too.
  test('a set that stopped at the page limit does not hold an entry while a background warm runs', async function(assert) {
    pages = {};
    for (var i = 0; i < 12; i++) {
      pages[i] = { descendants: [{ board: { id: '2_' + i, key: 'ex/p' + i, buttons: [] } }], next_offset: i + 1 };
    }
    pages[0].root = { board: { id: '1_1', key: 'ex/home', buttons: [] } };
    await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 5000 });
    assert.strictEqual(requests.length, 10, 'the first entry stopped at 10 pages');
    requests = [];
    // The root comes back root-only (as Modern's /tree?root_only=1 stores it) and its background warm hangs on page 0.
    boardDetailCache.set({ id: '1_1', key: 'ex/home', buttons: [] }, { force: true, root_only: true });
    chainPersistenceAjax(function(url) {
      var m = url.match(/\/api\/v1\/boards\/ex\/home\/tree\?offset=(\d+)/);
      if (m) { requests.push(Number(m[1])); return new RSVP.Promise(function() {}); }
      return undefined;
    });
    boardDetailCache.warm_full_tree_if_root_only('ex/home');
    var started = Date.now();
    var result = await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 3000 });
    assert.ok(Date.now() - started < 1000, 'answered at once');
    assert.true(result.attempted, 'the earlier attempt is honoured');
    assert.deepEqual(requests, [0], 'only the background warm asked for a page; no second set load');
  });

  test('two entries during one page-limited set load start only one set load', async function(assert) {
    pages = {};
    for (var i = 0; i < 12; i++) {
      pages[i] = { descendants: [{ board: { id: '2_' + i, key: 'ex/p' + i, buttons: [] } }], next_offset: i + 1 };
    }
    pages[0].root = { board: { id: '1_1', key: 'ex/home', buttons: [] } };
    await RSVP.all([boardDetailCache.load_set('ex/home'), boardDetailCache.load_set('ex/home')]);
    assert.strictEqual(requests.length, 10, '10 pages, not a second run of 10 after the first');
  });

  // A3 (adversarial review of the review fixes): a background warm that resumed partway stored only the later pages,
  // so it cannot say which boards make up the whole set.
  test('a background warm that resumed partway does not count the set as loaded', async function(assert) {
    assert.expect(4);
    var failed_once = false;
    chainPersistenceAjax(function(url) {
      if (/\/api\/v1\/boards\/ex\/home\/tree\?offset=2/.test(url) && !failed_once) { failed_once = true; requests.push(2); return RSVP.reject({ fakeXHR: { status: 503 } }); }
      return undefined;
    });
    boardDetailCache.set({ id: '1_1', key: 'ex/home', buttons: [] }, { force: true, root_only: true });
    await boardDetailCache.warm_full_tree_if_root_only('ex/home');
    requests = [];
    await boardDetailCache.warm_full_tree_if_root_only('ex/home');
    assert.deepEqual(requests, [2], 'the second warm resumed at page 2');
    assert.false(boardDetailCache.set_loaded('ex/home'), 'not recorded as the whole set');
    requests = [];
    var real_now = Date.now;
    Date.now = function() { return real_now() + 3 * 60 * 1000; }; // past the retry gap after the failed page (A2)
    try {
      var result = await boardDetailCache.load_set('ex/home');
      assert.deepEqual(requests, [0, 2], 'the set load starts from the first page');
      assert.true(result.complete, 'and then the set is loaded');
    } finally {
      Date.now = real_now;
    }
  });

  // A4 (adversarial review of the review fixes): the routes start the revision check just before the entry reads the
  // cache; after a lapse its answer confirms the set again, so the entry waits for it instead of re-downloading.
  test('an entry just after a lapse waits for the revision check instead of fetching the set again', async function(assert) {
    assert.expect(4);
    pages = { 0: { root: { board: { id: '1_1', key: 'ex/home', current_revision: 'h', buttons: [] } },
      descendants: [{ board: { id: '1_2', key: 'ex/food', current_revision: 'f', buttons: [] } }] } };
    await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 5000 });
    requests = [];
    var shows = [];
    var answer;
    var checks = 0;
    chainPersistenceAjax(function(url) {
      if (/\/api\/v1\/users\/1_9\/board_revisions/.test(url)) {
        checks += 1;
        if (checks === 1) { return RSVP.resolve({ '1_1': 'h', '1_2': 'f' }); }
        return new RSVP.Promise(function(resolve) { answer = resolve; });
      }
      if (/\/api\/v1\/boards\/ex\/(home|food)$/.test(url)) { shows.push(url); return new RSVP.Promise(function() {}); }
      return undefined;
    });
    // P2-1: an entry waits only for boards the last answer named, so there is an answer from before the lapse.
    await boardDetailCache.check_revisions({ id: '1_9' }, { force: true });
    var real_now = Date.now;
    Date.now = function() { return real_now() + 6 * 60 * 1000; };
    try {
      assert.false(boardDetailCache.set_loaded('ex/home'), 'six minutes later the copies have lapsed');
      boardDetailCache.check_revisions({ id: '1_9' });
      var entry = wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 3000 });
      answer({ '1_1': 'h', '1_2': 'f' });
      var result = await entry;
      assert.true(result.complete, 'the answer confirmed the set');
      assert.deepEqual(shows, [], 'no board fetched again');
      assert.deepEqual(requests, [], 'no tree page fetched again');
    } finally {
      Date.now = real_now;
    }
  });

  // F1 to F4 (second red-team pass on the A1 to A4 fixes).
  test('a revision check on the way does not hold a first load or a loaded set', async function(assert) {
    chainPersistenceAjax(function(url) {
      if (/\/board_revisions/.test(url)) { return new RSVP.Promise(function() {}); }
      return undefined;
    });
    boardDetailCache.check_revisions({ id: '1_9' });
    var first = await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 3000 });
    assert.true(first.complete, 'the first load ran without waiting for the check');
    var started = performance.now();
    var again = await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 3000 });
    assert.true(again.complete, 'loaded');
    assert.ok(performance.now() - started < 1000, 'answered at once');
  });

  test('a revision check on the way does not hold an entry into a set tried before', async function(assert) {
    pages = {};
    for (var i = 0; i < 12; i++) {
      pages[i] = { descendants: [{ board: { id: '2_' + i, key: 'ex/p' + i, buttons: [] } }], next_offset: i + 1 };
    }
    pages[0].root = { board: { id: '1_1', key: 'ex/home', buttons: [] } };
    await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 5000 });
    chainPersistenceAjax(function(url) {
      if (/\/board_revisions/.test(url)) { return new RSVP.Promise(function() {}); }
      return undefined;
    });
    boardDetailCache.check_revisions({ id: '1_9' });
    requests = [];
    var started = performance.now();
    var result = await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 3000 });
    assert.true(result.attempted, 'the earlier attempt is honoured');
    assert.ok(performance.now() - started < 1000, 'answered at once');
    assert.deepEqual(requests, [], 'nothing fetched');
  });

  test('a sign-out while an entry waits for the revision check starts nothing for the next session', async function(assert) {
    assert.expect(3);
    pages = { 0: { root: { board: { id: '1_1', key: 'ex/home', current_revision: 'h', buttons: [] } },
      descendants: [{ board: { id: '1_2', key: 'ex/food', current_revision: 'f', buttons: [] } }] } };
    await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 5000 });
    requests = [];
    var shows = [];
    var answer;
    var checks = 0;
    chainPersistenceAjax(function(url) {
      if (/\/board_revisions/.test(url)) {
        checks += 1;
        if (checks === 1) { return RSVP.resolve({ '1_1': 'h', '1_2': 'f' }); }
        return new RSVP.Promise(function(resolve) { answer = resolve; });
      }
      if (/\/api\/v1\/boards\/ex\/[a-z]+$/.test(url)) { shows.push(url); return new RSVP.Promise(function() {}); }
      return undefined;
    });
    await boardDetailCache.check_revisions({ id: '1_9' }, { force: true }); // P2-1: the last answer named these boards
    var real_now = Date.now;
    Date.now = function() { return real_now() + 6 * 60 * 1000; };
    try {
      boardDetailCache.check_revisions({ id: '1_9' });
      var entry = boardDetailCache.load_set('ex/home');
      boardDetailCache.clear();
      answer({});
      var result = await entry;
      assert.false(result.complete);
      assert.deepEqual(requests, [], 'no tree page for the old set');
      assert.deepEqual(shows, [], 'no board for the old set');
    } finally {
      Date.now = real_now;
    }
  });

  // P2-1, P2-3 and the hang measure (third red-team pass).
  test('a lapsed set the last answer did not name does not wait for a check on the way', async function(assert) {
    assert.expect(2);
    pages = { 0: { root: { board: { id: '1_1', key: 'ex/home', current_revision: 'h', buttons: [] } },
      descendants: [{ board: { id: '1_2', key: 'ex/food', current_revision: 'f', buttons: [] } }] } };
    await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 5000 });
    chainPersistenceAjax(function(url) {
      if (/\/board_revisions/.test(url)) { return new RSVP.Promise(function() {}); }
      if (/\/api\/v1\/boards\/ex\/[a-z]+$/.test(url)) { return new RSVP.Promise(function() {}); }
      return undefined;
    });
    var real_now = Date.now;
    Date.now = function() { return real_now() + 6 * 60 * 1000; };
    try {
      boardDetailCache.check_revisions({ id: '1_9' });
      var started = performance.now();
      var result = await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 3000 });
      assert.ok(performance.now() - started < 500, 'answered at once: no answer can confirm boards it never named');
      assert.true(result.refreshing, 'the lapsed boards are fetched in the background');
    } finally {
      Date.now = real_now;
    }
  });

  test('a check that does not answer holds a lapsed set for about a second at most', async function(assert) {
    assert.expect(3);
    pages = { 0: { root: { board: { id: '1_1', key: 'ex/home', current_revision: 'h', buttons: [] } },
      descendants: [{ board: { id: '1_2', key: 'ex/food', current_revision: 'f', buttons: [] } }] } };
    await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 5000 });
    var checks = 0;
    chainPersistenceAjax(function(url) {
      if (/\/board_revisions/.test(url)) {
        checks += 1;
        return checks === 1 ? RSVP.resolve({ '1_1': 'h', '1_2': 'f' }) : new RSVP.Promise(function() {});
      }
      if (/\/api\/v1\/boards\/ex\/[a-z]+$/.test(url)) { return new RSVP.Promise(function() {}); }
      return undefined;
    });
    await boardDetailCache.check_revisions({ id: '1_9' }, { force: true });
    var real_now = Date.now;
    Date.now = function() { return real_now() + 6 * 60 * 1000; };
    try {
      boardDetailCache.check_revisions({ id: '1_9' });
      assert.strictEqual(checks, 2, 'a second check is on the way and never answers');
      var started = performance.now();
      var result = await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 3000 });
      assert.ok(performance.now() - started < 2000, 'not the whole 3 s budget');
      assert.true(result.refreshing, 'then the lapsed boards are fetched in the background');
    } finally {
      Date.now = real_now;
    }
  });

  test('a sign-out while an entry waits on a background warm starts nothing after it', async function(assert) {
    var release;
    var first_pages = 0;
    chainPersistenceAjax(function(url) {
      if (/\/api\/v1\/boards\/ex\/home\/tree\?offset=0/.test(url)) {
        first_pages += 1;
        return new RSVP.Promise(function(resolve) { release = function() { resolve(pages[0]); }; });
      }
      return undefined;
    });
    boardDetailCache.set({ id: '1_1', key: 'ex/home', buttons: [] }, { force: true, root_only: true });
    boardDetailCache.warm_full_tree_if_root_only('ex/home');
    var entry = boardDetailCache.load_set('ex/home');
    boardDetailCache.clear();
    release();
    var result = await entry;
    assert.false(result.complete);
    assert.strictEqual(first_pages, 1, 'no set load for the previous session after the warm');
  });

  test('a slow warm that is still receiving pages does not count as hanging', async function(assert) {
    assert.expect(2);
    var release;
    var held = false;
    chainPersistenceAjax(function(url) {
      if (/\/api\/v1\/boards\/ex\/home\/tree\?offset=0/.test(url) && !held) {
        held = true;
        return new RSVP.Promise(function(resolve) { release = function() { resolve(pages[0]); }; });
      }
      if (/\/api\/v1\/boards\/ex\/home\/tree\?offset=2/.test(url)) { return new RSVP.Promise(function() {}); }
      return undefined;
    });
    boardDetailCache.set({ id: '1_1', key: 'ex/home', buttons: [] }, { force: true, root_only: true });
    boardDetailCache.warm_full_tree_if_root_only('ex/home');
    var real_now = Date.now;
    Date.now = function() { return real_now() + 9000; };
    try {
      release(); // page 0 arrives 9 s after the warm started; page 2 is now on the way
      await new RSVP.Promise(function(resolve) { setTimeout(resolve, 50); });
      var done = false;
      var entry = wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 1000 }).then(function(r) { done = true; return r; });
      await new RSVP.Promise(function(resolve) { setTimeout(resolve, 300); });
      assert.false(done, 'still waiting: the last page arrived just now');
      var result = await entry;
      assert.true(result.timed_out, 'the entry budget ends the wait as usual');
    } finally {
      Date.now = real_now;
    }
  });

  test('failures far apart do not end the attempts for the session', async function(assert) {
    assert.expect(2);
    chainPersistenceAjax(function(url) {
      if (/\/api\/v1\/boards\/ex\/home\/tree\?offset=2/.test(url)) { requests.push(2); return RSVP.reject({ fakeXHR: { status: 503 } }); }
      return undefined;
    });
    var real_now = Date.now;
    try {
      await boardDetailCache.load_set('ex/home');
      Date.now = function() { return real_now() + 11 * 60 * 1000; };
      await boardDetailCache.load_set('ex/home');
      requests = [];
      Date.now = function() { return real_now() + 14 * 60 * 1000; };
      var third = await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 3000 });
      assert.notOk(third.attempted, 'two failures 11 minutes apart are not two in a row');
      assert.deepEqual(requests, [0, 2], 'tried again');
    } finally {
      Date.now = real_now;
    }
  });

  test('a caller with a longer budget still waits for a background warm past 8 s', async function(assert) {
    assert.expect(2);
    var release;
    var held = false;
    chainPersistenceAjax(function(url) {
      if (/\/api\/v1\/boards\/ex\/home\/tree\?offset=0/.test(url) && !held) {
        held = true;
        requests.push(0);
        return new RSVP.Promise(function(resolve) { release = function() { resolve(pages[0]); }; });
      }
      return undefined;
    });
    boardDetailCache.set({ id: '1_1', key: 'ex/home', buttons: [] }, { force: true, root_only: true });
    boardDetailCache.warm_full_tree_if_root_only('ex/home');
    var real_now = Date.now;
    Date.now = function() { return real_now() + 9000; };
    try {
      var done = false;
      var entry = wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 30000 }).then(function(r) { done = true; return r; });
      await new RSVP.Promise(function(resolve) { setTimeout(resolve, 300); });
      assert.false(done, 'still waiting: the sign-in home set has 30 s, not 8');
      release();
      var result = await entry;
      assert.true(result.complete, 'the set loaded');
    } finally {
      Date.now = real_now;
    }
  });

  // Traci's expectation check, 2026-12-06: the sign-in prefetch caches each owned board alone (root-only); a set load
  // kept those marks, so every folder tap in the set fetched that folder's tree again (no message, but a download).
  test('a whole set load clears the root-only mark on every board of the set', async function(assert) {
    boardDetailCache.set({ id: '1_2', key: 'ex/food', buttons: [] }, { root_only: true });
    boardDetailCache.set({ id: '1_5', key: 'ex/places', buttons: [] }, { root_only: true });
    var result = await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 5000 });
    assert.true(result.complete, 'the whole set arrived');
    assert.false(boardDetailCache.is_root_only('ex/food'), 'a folder from the first page no longer needs its own tree');
    assert.false(boardDetailCache.is_root_only('ex/places'), 'nor one from the last page');
  });

  test('a set load stopped at the page limit leaves the root-only marks', async function(assert) {
    pages = {};
    for (var i = 0; i < 12; i++) {
      pages[i] = { descendants: [{ board: { id: '2_' + i, key: 'ex/p' + i, buttons: [] } }], next_offset: i + 1 };
    }
    pages[0].root = { board: { id: '1_1', key: 'ex/home', buttons: [] } };
    boardDetailCache.set({ id: '2_3', key: 'ex/p3', buttons: [] }, { root_only: true });
    await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 5000 });
    assert.true(boardDetailCache.is_root_only('ex/p3'), 'its own sub-boards may be on pages that never loaded');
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
    assert.expect(3);
    var failed_once = false;
    chainPersistenceAjax(function(url) {
      if (/tree\?offset=2/.test(url) && !failed_once) { failed_once = true; requests.push(2); return RSVP.reject({ fakeXHR: { status: 503 } }); }
      return undefined;
    });
    var first = await boardDetailCache.load_set('ex/home');
    assert.false(first.complete, 'the first attempt failed on page 2');
    requests = [];
    // A2: right after a failure an entry does not try again (test below), so this one comes after the retry gap.
    var real_now = Date.now;
    Date.now = function() { return real_now() + 3 * 60 * 1000; };
    try {
      var second = await boardDetailCache.load_set('ex/home');
      assert.deepEqual(requests, [0, 2], 'from the first page, not from page 2');
      assert.true(second.complete);
    } finally {
      Date.now = real_now;
    }
  });

  // A2 (adversarial review of the review fixes): with the server failing or silent, entries stop waiting for the set.
  test('a set whose load failed does not hold the next entry and is not asked for again at once', async function(assert) {
    chainPersistenceAjax(function(url) {
      if (/\/api\/v1\/boards\/ex\/home\/tree\?offset=2/.test(url)) { requests.push(2); return RSVP.reject({ fakeXHR: { status: 503 } }); }
      return undefined;
    });
    var first = await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 5000 });
    assert.false(first.complete, 'the first entry gave up on the failed page');
    requests = [];
    var started = performance.now();
    var second = await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 3000 });
    assert.false(second.complete);
    assert.ok(performance.now() - started < 1000, 'answered at once');
    assert.deepEqual(requests, [], 'no page asked for again');
  });

  test('a set that fails again after the retry gap is marked as tried and not held for again', async function(assert) {
    assert.expect(3);
    chainPersistenceAjax(function(url) {
      if (/\/api\/v1\/boards\/ex\/home\/tree\?offset=2/.test(url)) { requests.push(2); return RSVP.reject({ fakeXHR: { status: 503 } }); }
      return undefined;
    });
    var real_now = Date.now;
    try {
      await boardDetailCache.load_set('ex/home');
      Date.now = function() { return real_now() + 3 * 60 * 1000; };
      await boardDetailCache.load_set('ex/home');
      assert.deepEqual(requests, [0, 2, 0, 2], 'two attempts, one before and one after the gap');
      requests = [];
      Date.now = function() { return real_now() + 6 * 60 * 1000; };
      var third = await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 3000 });
      assert.true(third.attempted, 'two failures in a row end the attempts for this session');
      assert.deepEqual(requests, [], 'no third attempt');
    } finally {
      Date.now = real_now;
    }
  });

  test('an entry waiting on a background warm whose page fails does not start a set load after it', async function(assert) {
    var fail_page;
    chainPersistenceAjax(function(url) {
      if (/\/api\/v1\/boards\/ex\/home\/tree\?offset=0/.test(url)) {
        requests.push(0);
        return new RSVP.Promise(function(resolve, reject) { fail_page = function() { reject({ fakeXHR: { status: 503 } }); }; });
      }
      return undefined;
    });
    boardDetailCache.set({ id: '1_1', key: 'ex/home', buttons: [] }, { force: true, root_only: true });
    boardDetailCache.warm_full_tree_if_root_only('ex/home');
    var entry = boardDetailCache.load_set('ex/home');
    fail_page();
    var result = await entry;
    assert.false(result.complete);
    assert.deepEqual(requests, [0], 'only the background warm\'s page; no set load after its failure');
  });

  test('a set load still hanging after the entry budget does not hold the next entry', async function(assert) {
    assert.expect(4);
    chainPersistenceAjax(function(url) {
      if (/\/api\/v1\/boards\/ex\/home\/tree\?offset=2/.test(url)) { requests.push(2); return new RSVP.Promise(function() {}); }
      return undefined;
    });
    var first = await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 50 });
    assert.true(first.timed_out, 'the first entry ran out of budget');
    var real_now = Date.now;
    Date.now = function() { return real_now() + 9000; };
    try {
      var started = performance.now();
      var second = await wait_for_set(boardDetailCache, 'ex/home', { budget_ms: 3000 });
      assert.false(second.complete);
      assert.ok(performance.now() - started < 1000, 'answered at once');
    } finally {
      Date.now = real_now;
    }
    assert.deepEqual(requests, [0, 2], 'no new page request');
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
