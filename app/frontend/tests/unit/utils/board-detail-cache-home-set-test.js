import { module, test } from 'qunit';
import RSVP from 'rsvp';
import boardDetailCache, { cache_generation } from 'frontend/utils/board_detail_cache';
import boardsPageListCache from 'frontend/utils/boards_page_list_cache';
import LingoLinq from 'frontend/app';
import { setupTest } from '../../helpers';
import { chainPersistenceAjax, persistenceTarget, stubOnPersistence } from '../../helpers/persistence-stub';
import { restoreStubs, stub } from '../../helpers/jasmine';
import { settled, waitUntil } from '@ember/test-helpers';

/* Stage D of the board cache work (docs/task-management/2026-12-04_basic-save-board-cache.md, requirement 2, Traci
 * 2026-12-04): at sign-in the home board AND every board under it load in full before any liked, owned or public
 * board. The sign-in pipeline (_run_prefetch_pipeline, phase 1) used to fetch the home board only
 * (/tree?root_only=1), so its folders waited until the home board was first opened. */
module('Unit | Utility | board_detail_cache home set first at sign-in', function(hooks) {
  setupTest(hooks);

  var saved_app_state;
  hooks.beforeEach(function() {
    boardDetailCache.clear();
    boardsPageListCache.setMineListBusy(false);
    boardsPageListCache.setBoardsPageActive(false);
    saved_app_state = LingoLinq.appState;
    LingoLinq.appState = { get: function() { return null; } };
    var target = persistenceTarget();
    var priorGet = (target && typeof target.get === 'function') ? target.get.bind(target) : null;
    stubOnPersistence('get', function(key) {
      if (key === 'online') { return true; }
      return priorGet ? priorGet(key) : undefined;
    });
  });
  hooks.afterEach(function() {
    LingoLinq.appState = saved_app_state;
    boardDetailCache.clear();
    restoreStubs();
  });

  test('the whole home set loads before the liked board', async function(assert) {
    var order = [];
    chainPersistenceAjax(function(url) {
      if (/\/boards\/user\/home\/tree\?root_only=1/.test(url)) {
        order.push('home root');
        return RSVP.resolve({ root: { board: { id: '1_1', key: 'user/home', buttons: [] } } });
      }
      var page = url.match(/\/boards\/user\/home\/tree\?offset=(\d+)/);
      if (page) {
        order.push('home page ' + page[1]);
        if (page[1] === '0') {
          return RSVP.resolve({ root: { board: { id: '1_1', key: 'user/home', buttons: [] } },
            descendants: [{ board: { id: '1_2', key: 'user/food', buttons: [] } }], next_offset: 1 });
        }
        return RSVP.resolve({ descendants: [{ board: { id: '1_3', key: 'user/drinks', buttons: [] } }] });
      }
      if (/\/boards\/user\/liked\/tree\?root_only=1/.test(url)) {
        order.push('liked root');
        return RSVP.resolve({ root: { board: { id: '1_9', key: 'user/liked', buttons: [] } } });
      }
      if (/\/api\/v1\/boards\?/.test(url)) { return RSVP.resolve([]); }
      if (/\/tree/.test(url)) { order.push('other ' + url); return RSVP.resolve({}); }
      return undefined;
    });
    var user = {
      get: function(k) {
        if (k === 'feature_flags') { return { background_board_prefetch: true }; }
        if (k === 'id') { return '1_50'; }
        if (k === 'preferences.home_board') { return { key: 'user/home', id: '1_1' }; }
        if (k === 'preferences.skin') { return 'default'; }
        if (k === 'preferences.preferred_symbols') { return 'original'; }
        if (k === 'stats.starred_board_refs') { return [{ key: 'user/liked' }]; }
        return null;
      }
    };

    await boardDetailCache._run_prefetch_pipeline(user, { skin: 'default', preferred_symbols: 'original' }, { gapMs: 0, home_set: true });

    assert.deepEqual(order.slice(0, 4), ['home root', 'home page 0', 'home page 1', 'liked root'], 'the home set, every page, then the liked board');
    assert.true(boardDetailCache.set_loaded('user/home'), 'the home set counts as loaded');
    assert.ok(boardDetailCache.get('user/drinks'), 'a sub-board from the last page is cached');
  });

  test('the sign-in entry point asks for the home set', async function(assert) {
    var seen = [];
    chainPersistenceAjax(function(url) {
      if (/board_revisions/.test(url)) { return RSVP.resolve({}); }
      return undefined;
    });
    stub(boardDetailCache, '_run_prefetch_pipeline', function(user, warm_opts, opts) { seen.push(opts || {}); return RSVP.resolve(); });
    var user = { get: function(k) { return k === 'id' ? '1_50' : null; } };
    boardDetailCache.prefetch_for_user(user);
    await waitUntil(function() { return seen.length > 0; }, { timeout: 3000 }).catch(function() {});
    assert.strictEqual(seen.length, 1, 'the pipeline ran once');
    assert.true(seen[0].home_set, 'prefetch_for_user asks for the whole home set');
  });

  // In the app, sign-in starts prefetch_for_user under the placeholder id 'self' and again under the record id once the
  // user record loads (app-state on_user_change); the check answers for the signed-in user either way, so it runs once.
  test('sign-in asks for revisions once when the user changes from its placeholder id to its record id', async function(assert) {
    var checks = [];
    chainPersistenceAjax(function(url) {
      if (/board_revisions/.test(url)) { checks.push(url); return RSVP.resolve({}); }
      return undefined;
    });
    stub(boardDetailCache, '_run_prefetch_pipeline', function() { return RSVP.resolve(); });
    boardDetailCache.prefetch_for_user({ get: function(k) { return k === 'id' ? 'self' : null; } });
    await waitUntil(function() { return checks.length > 0; }, { timeout: 3000 }).catch(function() {});
    await new RSVP.Promise(function(resolve) { setTimeout(resolve, 20); });
    boardDetailCache.prefetch_for_user({ get: function(k) { return k === 'id' ? '1_50' : null; } });
    await settled();
    assert.strictEqual(checks.length, 1, 'one revisions request for the two starts');
  });

  // P2-4 (low findings): a sign-out while phase 1 waits for the home board must not start the previous person's home
  // set under the next session.
  test('P2-4: a sign-out during phase 1 starts no home set load', async function(assert) {
    var release;
    var pages = [];
    chainPersistenceAjax(function(url) {
      if (/\/boards\/user\/home\/tree\?root_only=1/.test(url)) { return new RSVP.Promise(function(resolve) { release = function() { resolve({ root: { board: { id: '1_1', key: 'user/home', buttons: [] } } }); }; }); }
      if (/\/boards\/user\/home\/tree\?offset=/.test(url)) { pages.push(url); return RSVP.resolve({ root: { board: { id: '1_1', key: 'user/home', buttons: [] } }, descendants: [] }); }
      if (/\/api\/v1\/boards\?/.test(url)) { return RSVP.resolve([]); }
      return undefined;
    });
    var user = {
      get: function(k) {
        if (k === 'id') { return '1_50'; }
        if (k === 'preferences.home_board') { return { key: 'user/home', id: '1_1' }; }
        return null;
      }
    };
    var run = boardDetailCache._run_prefetch_pipeline(user, {}, { gapMs: 0, home_set: true, generation: cache_generation() });
    await waitUntil(function() { return !!release; }, { timeout: 2000 });
    boardDetailCache.clear();
    release();
    await run;
    assert.deepEqual(pages, [], 'no page of the previous home set');
  });

  test('P2-4: the sign-in entry point passes the cache generation to the pipeline', async function(assert) {
    var seen = [];
    chainPersistenceAjax(function(url) { if (/board_revisions/.test(url)) { return RSVP.resolve({}); } return undefined; });
    stub(boardDetailCache, '_run_prefetch_pipeline', function(user, warm_opts, opts) { seen.push(opts || {}); return RSVP.resolve(); });
    boardDetailCache.prefetch_for_user({ get: function(k) { return k === 'id' ? '1_50' : null; } });
    await waitUntil(function() { return seen.length > 0; }, { timeout: 3000 }).catch(function() {});
    assert.strictEqual((seen[0] || {}).generation, cache_generation(), 'the generation at sign-in');
  });

  test('a home set that is slow to load does not hold up the rest of sign-in', async function(assert) {
    var order = [];
    chainPersistenceAjax(function(url) {
      if (/\/boards\/user\/home\/tree\?root_only=1/.test(url)) { order.push('home root'); return RSVP.resolve({ root: { board: { id: '1_1', key: 'user/home', buttons: [] } } }); }
      if (/\/boards\/user\/home\/tree\?offset=/.test(url)) { order.push('home page'); return new RSVP.Promise(function() {}); }
      if (/\/boards\/user\/liked\/tree\?root_only=1/.test(url)) { order.push('liked root'); return RSVP.resolve({ root: { board: { id: '1_9', key: 'user/liked', buttons: [] } } }); }
      if (/\/api\/v1\/boards\?/.test(url)) { return RSVP.resolve([]); }
      return undefined;
    });
    var user = {
      get: function(k) {
        if (k === 'feature_flags') { return { background_board_prefetch: true }; }
        if (k === 'id') { return '1_50'; }
        if (k === 'preferences.home_board') { return { key: 'user/home', id: '1_1' }; }
        if (k === 'stats.starred_board_refs') { return [{ key: 'user/liked' }]; }
        return null;
      }
    };
    await boardDetailCache._run_prefetch_pipeline(user, {}, { gapMs: 0, home_set: true, home_set_budget_ms: 50 });
    assert.deepEqual(order.slice(0, 3), ['home root', 'home page', 'liked root'], 'the liked board still loads');
  });
});
