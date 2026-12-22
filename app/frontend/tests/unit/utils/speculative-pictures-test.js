import { module, test } from 'qunit';
import speculative_pictures from 'frontend/utils/speculative_pictures';
import capabilities from 'frontend/utils/capabilities';
import { setupTest } from '../../helpers';
import { persistenceTarget, stubOnPersistence } from '../../helpers/persistence-stub';
import { restoreStubs } from '../../helpers/jasmine';

/*
 * utils/speculative_pictures.js: when the board pages may preload pictures nobody is looking at yet (plan item 1.8).
 * held(): Data Saver or 2G (capabilities.constrained_connection), a sync running, or a first sync due on its own
 * (auto_sync on, this device never synced, and no sync started yet in this app session).
 * saved(url): the device already holds a saved copy the board grid will show (persistence.has_local_copy).
 */
module('Unit | Utility | speculative_pictures', function(hooks) {
  setupTest(hooks);
  var state = {};
  var constrained = false;
  var savedCheck = null;
  var savedCaches = null;

  hooks.beforeEach(function() {
    restoreStubs();
    state = {};
    constrained = false;
    stubOnPersistence('get', function(key) { return state[key]; });
    savedCheck = Object.getOwnPropertyDescriptor(capabilities, 'constrained_connection');
    capabilities.constrained_connection = function() { return constrained; };
    var target = persistenceTarget();
    savedCaches = { url_cache: target.url_cache, url_uncache: target.url_uncache };
  });

  hooks.afterEach(function() {
    var target = persistenceTarget();
    target.url_cache = savedCaches.url_cache;
    target.url_uncache = savedCaches.url_uncache;
    if (savedCheck) { Object.defineProperty(capabilities, 'constrained_connection', savedCheck); } else { delete capabilities.constrained_connection; }
    restoreStubs();
  });

  test('not held on a good connection with no sync running or due', function(assert) {
    state = { auto_sync: false, last_sync_at: 1 };
    assert.false(speculative_pictures.held(), 'browser default: auto-sync off, never synced');
    state = { auto_sync: true, last_sync_at: 1765500000 };
    assert.false(speculative_pictures.held(), 'auto-sync on, synced before');
  });

  test('held on Data Saver or 2G', function(assert) {
    constrained = true;
    state = { auto_sync: false, last_sync_at: 1765500000 };
    assert.true(speculative_pictures.held());
  });

  test('held while a sync runs', function(assert) {
    state = { syncing: true, auto_sync: false, last_sync_at: 1765500000 };
    assert.true(speculative_pictures.held());
  });

  test('held while a first sync is due on its own', function(assert) {
    state = { auto_sync: true, last_sync_at: 1 };
    assert.true(speculative_pictures.held(), 'never synced (1)');
    state = { auto_sync: true, last_sync_at: undefined };
    assert.true(speculative_pictures.held(), 'not read yet (undefined)');
    state = { auto_sync: true, last_sync_at: null };
    assert.true(speculative_pictures.held(), 'cleared (null)');
  });

  test('released once any sync has started this session, whatever its result', function(assert) {
    state = { auto_sync: true, last_sync_at: 1, last_sync_event_at: 1765500000000 };
    assert.false(speculative_pictures.held(), 'a first sync that failed or was cancelled does not hold preloads for good');
  });

  test('saved: only a known local copy not marked missing', function(assert) {
    var target = persistenceTarget();
    target.url_cache = { 'https://example.com/a.png': 'filesystem:a', 'https://example.com/b.png': false, 'https://example.com/c.png': null, 'https://example.com/d.png': 'filesystem:d' };
    target.url_uncache = { 'https://example.com/d.png': true };
    assert.true(speculative_pictures.saved('https://example.com/a.png'), 'saved copy');
    assert.false(speculative_pictures.saved('https://example.com/b.png'), 'false: known missing');
    assert.false(speculative_pictures.saved('https://example.com/c.png'), 'null');
    assert.false(speculative_pictures.saved('https://example.com/d.png'), 'marked missing (url_uncache)');
    assert.false(speculative_pictures.saved('https://example.com/e.png'), 'never seen');
    target.url_cache = null;
    target.url_uncache = null;
    assert.false(speculative_pictures.saved('https://example.com/a.png'), 'no caches at all');
  });
});
