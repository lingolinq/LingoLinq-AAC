import { module, test } from 'qunit';
import RSVP from 'rsvp';
import { waitUntil } from '@ember/test-helpers';
import boardDetailCache, { cache_generation } from 'frontend/utils/board_detail_cache';
import boardsPageListCache from 'frontend/utils/boards_page_list_cache';
import capabilities from 'frontend/utils/capabilities';
import LingoLinq from 'frontend/app';
import { setupTest } from '../../helpers';
import { chainPersistenceAjax, persistenceTarget, stubOnPersistence } from '../../helpers/persistence-stub';
import { restoreStubs } from '../../helpers/jasmine';

/* A BACKGROUND ANSWER THAT LANDS AFTER A SAVE (docs/task-management/2026-12-16_tree-page-stale-copy.md). A board saved while
 * a page of its set, the sign-in prefetch or a drawer prefetch was on the way must not get its pre-save copy back: not in
 * the cache, which the next open serves as current, and not in the store. A save drops the board's cached copy
 * (invalidate_board, controllers/board/index.js:1861-1864), including a board that was never cached (a Basic open fetches
 * with store.findRecord, routes/user/board-alt.js:83-96). Each answer below was asked for before that drop. */
module('Unit | Utility | board_detail_cache answers that land after a save', function(hooks) {
  setupTest(hooks);

  var savedStore, savedMobile, savedAppState, pushes, releases;

  function board(key, id, name, revision) {
    return { key: key, id: id, name: name, current_revision: revision, buttons: [] };
  }
  function page(root, descendants) {
    return { root: { board: root }, descendants: descendants.map(function(b) { return { board: b }; }) };
  }
  // A request that answers only when the test calls releases[url_part](answer).
  function held(url_part) {
    return new RSVP.Promise(function(resolve) { releases[url_part] = resolve; });
  }
  function pushed(key) {
    return pushes.filter(function(p) { return p && p.key === key; });
  }
  async function settle_a_moment() {
    await new RSVP.Promise(function(resolve) { setTimeout(resolve, 20); });
  }

  hooks.beforeEach(function() {
    restoreStubs();
    boardDetailCache.clear();
    boardsPageListCache.setMineListBusy(false);
    boardsPageListCache.setBoardsPageActive(false);
    savedStore = LingoLinq.store;
    savedMobile = capabilities.mobile;
    savedAppState = LingoLinq.appState;
    capabilities.mobile = false;
    LingoLinq.appState = { get: function() { return null; } };
    pushes = [];
    releases = {};
    LingoLinq.store = {
      normalize: function(type, data) { return data; },
      push: function(data) { pushes.push(data); return data; }
    };
    var target = persistenceTarget();
    var priorGet = (target && typeof target.get === 'function') ? target.get.bind(target) : null;
    stubOnPersistence('get', function(key) {
      if (key === 'online') { return true; }
      return priorGet ? priorGet(key) : undefined;
    });
  });

  hooks.afterEach(function() {
    boardDetailCache.clear();
    LingoLinq.store = savedStore;
    LingoLinq.appState = savedAppState;
    capabilities.mobile = savedMobile;
    restoreStubs();
  });

  test('a tree page for a board saved while it was on the way: the saved board does not get its old copy back', async function(assert) {
    chainPersistenceAjax(function(url) {
      if (/\/boards\/user\/home\/tree\?offset=0/.test(url)) { return held('page0'); }
      return undefined;
    });
    boardDetailCache.ingest_tree(page(board('user/home', '1_1', 'Home', 'a'), []), null, { root_only: true });
    pushes = [];
    var warm = boardDetailCache.warm_full_tree_if_root_only('user/home');
    await waitUntil(function() { return !!releases.page0; }, { timeout: 2000 });
    // Saved on Basic: the open board (cached) and a folder opened from the server before its page arrived (never cached).
    boardDetailCache.invalidate_board({ key: 'user/home', id: '1_1' });
    boardDetailCache.invalidate_board({ key: 'user/folder', id: '1_2' });
    releases.page0(page(board('user/home', '1_1', 'Home before the save', 'a'), [board('user/folder', '1_2', 'Folder before the save', 'a')]));
    await warm;
    assert.strictEqual(boardDetailCache.peek('user/home'), null, 'the saved board is not cached from the old page');
    assert.strictEqual(boardDetailCache.peek('user/folder'), null, 'nor the never-cached folder saved meanwhile');
    assert.deepEqual(pushed('user/home'), [], 'the old copy of the saved board is not pushed into the store');
    assert.deepEqual(pushed('user/folder'), [], 'nor the old copy of the folder');
  });

  test('a tree page does not push an older copy over a newer one the cache kept', async function(assert) {
    chainPersistenceAjax(function(url) {
      if (/\/boards\/user\/home\/tree\?offset=0/.test(url)) { return held('page0'); }
      return undefined;
    });
    boardDetailCache.ingest_tree(page(board('user/home', '1_1', 'Home', 'a'), []), null, { root_only: true });
    var warm = boardDetailCache.warm_full_tree_if_root_only('user/home');
    await waitUntil(function() { return !!releases.page0; }, { timeout: 2000 });
    // A Modern refresh stores the server's newer copy with force (controllers/user/board-detail.js:3029).
    boardDetailCache.set(board('user/folder', '1_2', 'Folder after the save', 'b'), { force: true });
    pushes = [];
    releases.page0(page(board('user/home', '1_1', 'Home', 'a'), [board('user/folder', '1_2', 'Folder before the save', 'a')]));
    await warm;
    assert.strictEqual(boardDetailCache.peek('user/folder').name, 'Folder after the save', 'the cache keeps the newer copy');
    assert.deepEqual(pushed('user/folder'), [], 'the older copy is not pushed into the store');
  });

  test('a tree page does not put back a board the revisions check dropped while it was on the way', async function(assert) {
    chainPersistenceAjax(function(url) {
      if (/\/boards\/user\/home\/tree\?offset=0/.test(url)) { return held('page0'); }
      if (/board_revisions/.test(url)) { return RSVP.resolve({ '1_2': 'b' }); }
      return undefined;
    });
    boardDetailCache.ingest_tree(page(board('user/home', '1_1', 'Home', 'a'), []), null, { root_only: true });
    boardDetailCache.set(board('user/folder', '1_2', 'Folder', 'a'));
    var warm = boardDetailCache.warm_full_tree_if_root_only('user/home');
    await waitUntil(function() { return !!releases.page0; }, { timeout: 2000 });
    var check = await boardDetailCache.check_revisions({ get: function(k) { return k === 'id' ? '1_50' : null; } }, { force: true });
    assert.deepEqual(check.dropped, ['1_2'], 'the check dropped the changed folder');
    pushes = [];
    releases.page0(page(board('user/home', '1_1', 'Home', 'a'), [board('user/folder', '1_2', 'Folder', 'a')]));
    await warm;
    assert.strictEqual(boardDetailCache.peek('user/folder'), null, 'the old revision is not cached again');
    assert.deepEqual(pushed('user/folder'), [], 'nor pushed');
  });

  test('the sign-in prefetch does not cache or push a board saved while its answer was on the way', async function(assert) {
    chainPersistenceAjax(function(url) {
      if (/\/boards\/user\/home\/tree\?root_only=1/.test(url)) { return held('root'); }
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
    var run = boardDetailCache._run_prefetch_pipeline(user, {}, { gapMs: 0, generation: cache_generation() });
    await waitUntil(function() { return !!releases.root; }, { timeout: 2000 });
    boardDetailCache.invalidate_board({ key: 'user/home', id: '1_1' }); // saved before the prefetch answered; never cached
    releases.root(page(board('user/home', '1_1', 'Home before the save', 'a'), []));
    await run;
    await settle_a_moment();
    assert.strictEqual(boardDetailCache.peek('user/home'), null, 'not cached');
    assert.deepEqual(pushed('user/home'), [], 'not pushed');
  });

  test('the drawer and folder prefetches do not cache a board saved while its answer was on the way', async function(assert) {
    chainPersistenceAjax(function(url) {
      if (/\/api\/v1\/boards\/user\/drawer$/.test(url)) { return held('drawer'); }
      if (/\/api\/v1\/boards\/user\/child$/.test(url)) { return held('child'); }
      return undefined;
    });
    var drawer = boardDetailCache.prefetch_boards(['user/drawer']);
    var linked = boardDetailCache.prefetch_linked({ id: '1_1', key: 'user/home', buttons: [{ id: 1, label: 'go', load_board: { id: '1_3', key: 'user/child' } }] });
    await waitUntil(function() { return !!releases.drawer && !!releases.child; }, { timeout: 2000 });
    boardDetailCache.invalidate_board({ key: 'user/drawer', id: '1_4' });
    boardDetailCache.invalidate('user/child');
    releases.drawer({ board: board('user/drawer', '1_4', 'Drawer before the save', 'a') });
    releases.child({ board: board('user/child', '1_3', 'Child before the save', 'a') });
    await drawer;
    await linked;
    assert.strictEqual(boardDetailCache.peek('user/drawer'), null, 'the drawer prefetch did not cache it');
    assert.strictEqual(boardDetailCache.peek('user/child'), null, 'nor the folder prefetch');
  });

  test('an answer asked for after a save is stored as usual', async function(assert) {
    chainPersistenceAjax(function(url) {
      if (/\/boards\/user\/home\/tree\?offset=0/.test(url)) { return held('page0'); }
      return undefined;
    });
    boardDetailCache.invalidate_board({ key: 'user/folder', id: '1_2' }); // an earlier save
    boardDetailCache.ingest_tree(page(board('user/home', '1_1', 'Home', 'a'), []), null, { root_only: true });
    var warm = boardDetailCache.warm_full_tree_if_root_only('user/home');
    await waitUntil(function() { return !!releases.page0; }, { timeout: 2000 });
    pushes = [];
    releases.page0(page(board('user/home', '1_1', 'Home', 'a'), [board('user/folder', '1_2', 'Folder after the save', 'b')]));
    await warm;
    assert.strictEqual(boardDetailCache.peek('user/folder').name, 'Folder after the save', 'cached');
    assert.strictEqual(pushed('user/folder').length, 1, 'pushed once');
  });

  // Why the store push matters (fact sheet, item c): pushing a board's payload replaces the attributes of the record
  // already in the store, which is what a later save sends.
  test('the real store: a pushed payload replaces the saved record\'s attributes', function(assert) {
    var store = this.owner.lookup('service:store');
    store.push({ data: { id: '1_900', type: 'board', attributes: { key: 'user/stored', name: 'After the save' } } });
    store.push({ data: { id: '1_900', type: 'board', attributes: { key: 'user/stored', name: 'Before the save' } } });
    assert.strictEqual(store.peekRecord('board', '1_900').get('name'), 'Before the save', 'the later push wins');
  });
});
