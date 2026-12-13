import { module, test } from 'qunit';
import RSVP from 'rsvp';
import boardDetailCache from 'frontend/utils/board_detail_cache';
import boardsPageListCache from 'frontend/utils/boards_page_list_cache';
import capabilities from 'frontend/utils/capabilities';
import LingoLinq from 'frontend/app';
import { setupTest } from '../../helpers';
import { chainPersistenceAjax, persistenceTarget, stubOnPersistence } from '../../helpers/persistence-stub';
import { restoreStubs } from '../../helpers/jasmine';

/*
 * Speculative picture preloads (folder pictures, the drawer's boards, the sign-in pipeline's other boards) are
 * skipped when capabilities.constrained_connection() says Data Saver or a 2G-like link; the board on screen and the
 * signed-in person's own home board still warm. Plan item 1.8: the offline sync downloads those pictures again.
 */
module('Unit | Utility | board-detail-cache on a constrained connection', function(hooks) {
  setupTest(hooks);
  var constrained = false;
  var savedCheck = null;
  var savedImage = null;
  var savedAppState = null;
  var loaded = [];
  var savedHidden = null;

  hooks.beforeEach(function() {
    restoreStubs();
    boardDetailCache.clear();
    boardsPageListCache.setBoardsPageActive(false);
    boardsPageListCache.setMineListBusy(false); // phase 4 waits while the Mine list is busy (board_detail_cache.js _wait_while_mine_list_busy)
    savedHidden = Object.getOwnPropertyDescriptor(document, 'hidden');
    Object.defineProperty(document, 'hidden', { configurable: true, get: function() { return false; } }); // the pipeline stops on a hidden tab
    savedAppState = LingoLinq.appState;
    var target = persistenceTarget();
    var priorGet = (target && typeof target.get === 'function') ? target.get.bind(target) : null;
    // No sync running or due (utils/speculative_pictures.js held()), so only the connection decides, whatever an earlier test left in the service.
    stubOnPersistence('get', function(key) {
      if (key === 'online') { return true; }
      if (key === 'syncing' || key === 'auto_sync') { return false; }
      return priorGet ? priorGet(key) : undefined;
    });
    constrained = false;
    savedCheck = Object.getOwnPropertyDescriptor(capabilities, 'constrained_connection');
    capabilities.constrained_connection = function() { return constrained; };
    loaded = [];
    savedImage = window.Image;
    window.Image = function() {
      var img = { complete: true, onload: null, onerror: null };
      Object.defineProperty(img, 'src', { set: function(v) { loaded.push(v); }, get: function() { return ''; } });
      return img;
    };
  });

  hooks.afterEach(function() {
    window.Image = savedImage;
    if (savedCheck) { Object.defineProperty(capabilities, 'constrained_connection', savedCheck); } else { delete capabilities.constrained_connection; }
    LingoLinq.appState = savedAppState;
    if (savedHidden) { Object.defineProperty(document, 'hidden', savedHidden); } else { delete document.hidden; }
    boardsPageListCache.setMineListBusy(false);
    boardDetailCache.clear();
    restoreStubs();
  });

  var board = function(key, id, url) {
    return { key: key, id: id, buttons: [], images: [{ id: 'img-' + id, url: url }], image_urls: { ['img-' + id]: url } };
  };
  var parent = { key: 'user/parent', id: '1_10', buttons: [{ load_board: { key: 'user/child', id: '1_11' } }] };
  var CHILD_URL = 'https://example.com/child-symbol.png';

  test('warm_linked_images loads no folder picture on a constrained connection', async function(assert) {
    boardDetailCache.set(board('user/child', '1_11', CHILD_URL));
    constrained = true;
    await boardDetailCache.warm_linked_images(parent);
    assert.deepEqual(loaded, [], 'nothing preloaded');
  });

  test('a skipped warm leaves nothing behind: the next call on a good connection warms', async function(assert) {
    boardDetailCache.set(board('user/child', '1_11', CHILD_URL));
    constrained = true;
    await boardDetailCache.warm_linked_images(parent);
    constrained = false;
    await boardDetailCache.warm_linked_images(parent);
    assert.deepEqual(loaded, [CHILD_URL], 'warmed once the connection is good');
  });

  test('prefetch_boards loads no picture for cached or fetched drawer boards on a constrained connection', async function(assert) {
    boardDetailCache.set(board('user/cached', '1_4', 'https://example.com/cached.png'));
    chainPersistenceAjax(function() { return RSVP.resolve({ board: board('user/fetched', '1_5', 'https://example.com/fetched.png') }); });
    constrained = true;
    await boardDetailCache.prefetch_boards(['user/cached', 'user/fetched']);
    assert.deepEqual(loaded, [], 'nothing preloaded');
    assert.ok(boardDetailCache.get('user/fetched'), 'the board itself is still fetched and cached');
  });

  test('prefetch_boards still warms both kinds on a good connection', async function(assert) {
    boardDetailCache.set(board('user/cached', '1_4', 'https://example.com/cached.png'));
    chainPersistenceAjax(function() { return RSVP.resolve({ board: board('user/fetched', '1_5', 'https://example.com/fetched.png') }); });
    await boardDetailCache.prefetch_boards(['user/cached', 'user/fetched']);
    assert.deepEqual(loaded.slice().sort(), ['https://example.com/cached.png', 'https://example.com/fetched.png']);
  });

  var pipeline = function(home_set) {
    LingoLinq.appState = { get: function(path) { return path === 'feature_flags.background_board_prefetch' ? true : null; } };
    chainPersistenceAjax(function(url) {
      if (url.indexOf('/tree') !== -1) {
        var key = url.split('/boards/')[1].split('/tree')[0];
        return RSVP.resolve({ root: { board: board(key, key === 'user/home' ? '1_1' : '1_2', 'https://example.com/' + key.split('/')[1] + '.png') }, descendants: [] });
      }
      return RSVP.resolve({ board: [], meta: { more: false } });
    });
    var user = { get: function(k) {
      if (k === 'feature_flags') { return { background_board_prefetch: true }; }
      if (k === 'id') { return '1_50'; }
      if (k === 'preferences.home_board') { return { key: 'user/home', id: '1_1' }; }
      if (k === 'stats.starred_board_refs') { return [{ key: 'user/liked' }]; }
      return null;
    } };
    return boardDetailCache._run_prefetch_pipeline(user, {}, { gapMs: 0, home_set: home_set });
  };

  test('sign-in on a constrained connection warms only the person\'s own home board', async function(assert) {
    constrained = true;
    await pipeline(true);
    assert.deepEqual(loaded, ['https://example.com/home.png'], 'the liked board\'s pictures are not preloaded');
  });

  test('a supervisee\'s pipeline on a constrained connection warms no root', async function(assert) {
    constrained = true;
    await pipeline(false);
    assert.ok(boardDetailCache.get('user/home'), 'the pipeline ran: the home board itself is cached');
    assert.deepEqual(loaded, [], 'a communicator\'s home board is speculative for the supervisor');
  });

  test('sign-in on a good connection warms every root as before', async function(assert) {
    await pipeline(true);
    assert.deepEqual(loaded.slice().sort(), ['https://example.com/home.png', 'https://example.com/liked.png']);
  });
});
