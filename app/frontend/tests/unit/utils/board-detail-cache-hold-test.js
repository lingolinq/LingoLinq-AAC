import { module, test } from 'qunit';
import RSVP from 'rsvp';
import boardDetailCache from 'frontend/utils/board_detail_cache';
import boardsPageListCache from 'frontend/utils/boards_page_list_cache';
import speculative_pictures from 'frontend/utils/speculative_pictures';
import LingoLinq from 'frontend/app';
import { setupTest } from '../../helpers';
import { chainPersistenceAjax, persistenceTarget, stubOnPersistence } from '../../helpers/persistence-stub';
import { restoreStubs } from '../../helpers/jasmine';

/*
 * Plan item 1.8: speculative picture preloads wait while utils/speculative_pictures.js held() is true (a sync running,
 * a first sync due, Data Saver or 2G), stop between batches when it becomes true, and no warm loads a picture the
 * device already holds (saved()), because the board grid shows the saved copy.
 */
module('Unit | Utility | board-detail-cache hold and saved pictures', function(hooks) {
  setupTest(hooks);
  var held = function() { return false; };
  var saved = function() { return false; };
  var originals = null;
  var savedImage = null;
  var savedAppState = null;
  var savedHidden = null;
  var loaded = [];

  hooks.beforeEach(function() {
    restoreStubs();
    boardDetailCache.clear();
    boardsPageListCache.setBoardsPageActive(false);
    boardsPageListCache.setMineListBusy(false);
    savedHidden = Object.getOwnPropertyDescriptor(document, 'hidden');
    Object.defineProperty(document, 'hidden', { configurable: true, get: function() { return false; } });
    savedAppState = LingoLinq.appState;
    var target = persistenceTarget();
    var priorGet = (target && typeof target.get === 'function') ? target.get.bind(target) : null;
    stubOnPersistence('get', function(key) { return key === 'online' ? true : (priorGet ? priorGet(key) : undefined); });
    held = function() { return false; };
    saved = function() { return false; };
    originals = { held: speculative_pictures.held, saved: speculative_pictures.saved };
    speculative_pictures.held = function() { return held(); };
    speculative_pictures.saved = function(url) { return saved(url); };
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
    speculative_pictures.held = originals.held;
    speculative_pictures.saved = originals.saved;
    LingoLinq.appState = savedAppState;
    if (savedHidden) { Object.defineProperty(document, 'hidden', savedHidden); } else { delete document.hidden; }
    boardsPageListCache.setMineListBusy(false);
    boardDetailCache.clear();
    restoreStubs();
  });

  var urls = function(prefix, n) { var list = []; for (var i = 1; i <= n; i++) { list.push('https://example.com/' + prefix + '-' + i + '.png'); } return list; };
  var board = function(key, id, list) {
    var images = list.map(function(url, i) { return { id: id + '-img-' + i, url: url }; });
    var image_urls = {}; images.forEach(function(img) { image_urls[img.id] = img.url; });
    return { key: key, id: id, buttons: [], images: images, image_urls: image_urls };
  };
  var parent = { key: 'user/parent', id: '1_10', buttons: [{ load_board: { key: 'user/child', id: '1_11' } }] };

  test('folder pictures are not preloaded while held', async function(assert) {
    boardDetailCache.set(board('user/child', '1_11', urls('child', 3)));
    held = function() { return true; };
    await boardDetailCache.warm_linked_images(parent);
    assert.deepEqual(loaded, []);
  });

  test('a folder preload stops between batches once held, and a later call sends the rest', async function(assert) {
    var list = urls('child', 25); // two batches of 20 (WARM_BATCH)
    boardDetailCache.set(board('user/child', '1_11', list));
    held = function() { return loaded.length >= 20; }; // a sync starts after the first batch
    await boardDetailCache.warm_linked_images(parent);
    assert.strictEqual(loaded.length, 20, 'the second batch is not sent');
    held = function() { return false; };
    await boardDetailCache.warm_linked_images(parent);
    assert.deepEqual(loaded.slice(20), list.slice(20), 'the unsent five are not marked as warmed, so they go now');
  });

  test('the board on screen still preloads while held, but never a saved picture', async function(assert) {
    var list = urls('screen', 3);
    held = function() { return true; };
    saved = function(url) { return url === list[1]; };
    await boardDetailCache.warm_images(board('user/screen', '1_20', list));
    assert.deepEqual(loaded, [list[0], list[2]], 'on-screen pictures load; the saved one is skipped');
  });

  test('a speculative warm_images call stops while held', async function(assert) {
    held = function() { return true; };
    await boardDetailCache.warm_images(board('user/other', '1_21', urls('other', 2)), { speculative: true });
    assert.deepEqual(loaded, []);
  });

  test('a drawer preload stops between batches once held', async function(assert) {
    boardDetailCache.set(board('user/cached', '1_4', urls('cached', 2)));
    var calls = 0;
    held = function() { calls++; return calls > 1; }; // free when the drawer asks, held by the first batch
    await boardDetailCache.prefetch_boards(['user/cached']);
    assert.deepEqual(loaded, [], 'the drawer\'s warm is speculative');
  });

  test('saved folder pictures are never preloaded', async function(assert) {
    var list = urls('child', 3);
    boardDetailCache.set(board('user/child', '1_11', list));
    saved = function(url) { return url !== list[2]; };
    await boardDetailCache.warm_linked_images(parent);
    assert.deepEqual(loaded, [list[2]]);
  });

  test('a sign-in root other than the person\'s own home stops between batches once held', async function(assert) {
    LingoLinq.appState = { get: function(path) { return path === 'feature_flags.background_board_prefetch' ? true : null; } };
    chainPersistenceAjax(function(url) {
      if (url.indexOf('/tree') !== -1) {
        var key = url.split('/boards/')[1].split('/tree')[0];
        return RSVP.resolve({ root: { board: board(key, key === 'user/home' ? '1_1' : '1_2', ['https://example.com/' + key.split('/')[1] + '.png']) }, descendants: [] });
      }
      return RSVP.resolve({ board: [], meta: { more: false } });
    });
    var calls = 0;
    held = function() { calls++; return calls > 1; }; // free when the liked root is scheduled, held by its first batch
    var user = { get: function(k) {
      if (k === 'feature_flags') { return { background_board_prefetch: true }; }
      if (k === 'id') { return '1_50'; }
      if (k === 'preferences.home_board') { return { key: 'user/home', id: '1_1' }; }
      if (k === 'stats.starred_board_refs') { return [{ key: 'user/liked' }]; }
      return null;
    } };
    await boardDetailCache._run_prefetch_pipeline(user, {}, { gapMs: 0, home_set: true });
    assert.ok(boardDetailCache.get('user/liked'), 'the liked board itself was fetched');
    assert.deepEqual(loaded, ['https://example.com/home.png'], 'only the person\'s own home board preloaded');
  });
});
