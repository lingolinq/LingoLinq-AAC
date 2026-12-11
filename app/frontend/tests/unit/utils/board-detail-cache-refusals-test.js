import { module, test } from 'qunit';
import RSVP from 'rsvp';
import EmberObject from '@ember/object';
import { waitUntil } from '@ember/test-helpers';
import LingoLinq from 'frontend/app';
import boardDetailCache from 'frontend/utils/board_detail_cache';
import { setupTest } from '../../helpers';
import { chainPersistenceAjax, persistenceTarget, stubOnPersistence } from '../../helpers/persistence-stub';
import { restoreStubs, stub } from '../../helpers/jasmine';

/* Review of #1470 (High, 2026-12-07): boards open from the cache at any age and are fetched again in the background, so
 * a board whose access was removed must leave the cache when the server refuses that fetch, or it stays viewable for
 * the session. A refusal is what the route already treats as one (utils/board_device_copy.js server_refused): a 404 with
 * an error body, or a 400 "Not authorized" to view while acting as yourself; home and sidebar boards keep their copy
 * (the communicator keeps a voice), and nothing is judged before the session user is known. */
var denied = { fakeXHR: { status: 400, responseJSON: { error: 'Not authorized', unauthorized: true, permission: 'view', status: 400 } }, message: 'error', result: 'Not authorized' };
var missing = { fakeXHR: { status: 404, responseJSON: { error: 'Record not found', status: 404 } } };
var server_error = { fakeXHR: { status: 503 } };
var no_answer = { fakeXHR: { status: 0 }, message: 'error', result: '' };

module('Unit | Utility | board_detail_cache refusals', function(hooks) {
  setupTest(hooks);
  var real_now, answer, appState, requests;
  hooks.beforeEach(function() {
    boardDetailCache.clear();
    real_now = Date.now;
    requests = [];
    answer = function() { return RSVP.reject(denied); };
    appState = EmberObject.create({ sessionUser: EmberObject.create({ user_name: 'me', supervisees: [], preferences: { home_board: { key: 'me/home', id: '1_1' } } }) });
    stub(LingoLinq, 'appState', appState);
    stub(LingoLinq, 'session', EmberObject.create({ as_user_id: null }));
    var target = persistenceTarget();
    var priorGet = (target && typeof target.get === 'function') ? target.get.bind(target) : null;
    stubOnPersistence('get', function(key) { return key === 'online' ? true : (priorGet ? priorGet(key) : undefined); });
    chainPersistenceAjax(function(url, opts) {
      if (/\/api\/v1\/boards\/(me|other)\/[a-z]+$/.test(url)) { requests.push(url); return answer(url); }
      return undefined;
    });
  });
  hooks.afterEach(function() {
    Date.now = real_now;
    boardDetailCache.clear();
    restoreStubs();
  });
  function later(minutes) { Date.now = function() { return real_now() + minutes * 60 * 1000; }; }
  async function refresh_in_background(key) {
    boardDetailCache.serve_cached(key);
    await waitUntil(function() { return requests.length > 0; }, { timeout: 2000 });
    await new RSVP.Promise(function(resolve) { setTimeout(resolve, 20); });
  }

  test('a background refresh the server refuses to show drops the copy', async function(assert) {
    boardDetailCache.set({ id: '2_1', key: 'other/private', buttons: [] });
    later(31);
    await refresh_in_background('other/private');
    assert.strictEqual(boardDetailCache.serve_cached('other/private'), null, 'gone: the next open asks the server');
  });

  test('a board deleted on the server (404) is dropped', async function(assert) {
    answer = function() { return RSVP.reject(missing); };
    boardDetailCache.set({ id: '2_2', key: 'other/deleted', buttons: [] });
    later(31);
    await refresh_in_background('other/deleted');
    assert.strictEqual(boardDetailCache.peek('other/deleted'), null);
  });

  test('the home board keeps its copy after a refusal or a 404', async function(assert) {
    boardDetailCache.set({ id: '1_1', key: 'me/home', buttons: [] });
    later(31);
    await refresh_in_background('me/home');
    answer = function() { return RSVP.reject(missing); };
    requests = [];
    boardDetailCache.set({ id: '1_1', key: 'me/home', buttons: [] }, { force: true });
    later(62);
    await refresh_in_background('me/home');
    assert.ok(boardDetailCache.peek('me/home'), 'kept: the communicator keeps a voice');
  });

  test('a server error or no answer keeps the copy', async function(assert) {
    answer = function() { return RSVP.reject(server_error); };
    boardDetailCache.set({ id: '2_3', key: 'other/flaky', buttons: [] });
    later(31);
    await refresh_in_background('other/flaky');
    assert.ok(boardDetailCache.peek('other/flaky'), 'kept after a 503');
    answer = function() { return RSVP.reject(no_answer); };
    requests = [];
    await refresh_in_background('other/flaky');
    assert.ok(boardDetailCache.peek('other/flaky'), 'kept after no answer');
  });

  test('before the session user is known nothing is dropped, and acting as another user a denial keeps the copy', async function(assert) {
    appState.set('sessionUser', null);
    boardDetailCache.set({ id: '2_4', key: 'other/early', buttons: [] });
    later(31);
    await refresh_in_background('other/early');
    assert.ok(boardDetailCache.peek('other/early'), 'kept before the session user is known');
    appState.set('sessionUser', EmberObject.create({ user_name: 'me', supervisees: [], preferences: {} }));
    stub(LingoLinq, 'session', EmberObject.create({ as_user_id: '1_99' }));
    requests = [];
    await refresh_in_background('other/early');
    assert.ok(boardDetailCache.peek('other/early'), 'kept while acting as another user');
  });

  test('a linked-board prefetch the server refuses drops that board too', async function(assert) {
    boardDetailCache.set({ id: '2_5', key: 'other/child', buttons: [] });
    later(31);
    boardDetailCache.prefetch_linked({ id: '2_6', key: 'other/parent', buttons: [{ id: 1, label: 'go', load_board: { id: '2_5', key: 'other/child' } }] });
    await waitUntil(function() { return requests.length > 0; }, { timeout: 2000 });
    await new RSVP.Promise(function(resolve) { setTimeout(resolve, 20); });
    assert.strictEqual(boardDetailCache.peek('other/child'), null);
  });

  test('a refusal is reported to the listeners, so the page can leave a board on screen', async function(assert) {
    var heard = [];
    var unsubscribe = boardDetailCache.on_refused(function(key, id, err) { heard.push([key, id, !!err]); });
    boardDetailCache.set({ id: '2_7', key: 'other/onscreen', buttons: [] });
    later(31);
    await refresh_in_background('other/onscreen');
    unsubscribe();
    assert.deepEqual(heard, [['other/onscreen', '2_7', true]]);
  });

  // Proposal review F2: the revisions check asks for revoked boards (as the sync does) and drops them.
  test('the revisions check asks for revoked boards and drops them, except home and sidebar boards', async function(assert) {
    var sent = null;
    chainPersistenceAjax(function(url, opts) {
      if (/\/board_revisions/.test(url)) { sent = opts && opts.data; return RSVP.resolve({ revisions: { '1_1': 'h1' }, revoked_ids: ['2_8', '1_1'] }); }
      return undefined;
    });
    boardDetailCache.set({ id: '2_8', key: 'other/unshared', buttons: [] });
    boardDetailCache.set({ id: '1_1', key: 'me/home', current_revision: 'h1', buttons: [] });
    later(4);
    await boardDetailCache.check_revisions({ id: '1_5' }, { force: true });
    assert.strictEqual((sent || {}).include_revoked, '1', 'asks for revoked boards');
    assert.strictEqual(boardDetailCache.peek('other/unshared'), null, 'the revoked board is gone');
    assert.ok(boardDetailCache.peek('me/home'), 'the home board keeps its copy');
    later(8);
    assert.ok(boardDetailCache.get('me/home'), 'and the wrapped answer still confirms it: fetched 8 minutes ago, confirmed 4 minutes ago');
  });

  // Adversarial review of units 1-3 (2026-12-07), finding 1: a Basic save drops the cached copy instead of writing one,
  // so a background fetch that started before the save would land in the empty slot as a fresh copy and go into the store.
  test('a background answer for a board dropped while it was on the way (a save) is discarded', async function(assert) {
    var pushes = [];
    stub(LingoLinq, 'store', { normalize: function(type, data) { return data; }, push: function(data) { pushes.push(data); } });
    var release = null;
    answer = function() { return new RSVP.Promise(function(resolve) { release = function() { resolve({ board: { id: '2_1', key: 'other/private', name: 'Before the save', buttons: [] } }); }; }); };
    boardDetailCache.set({ id: '2_1', key: 'other/private', buttons: [] });
    later(31);
    boardDetailCache.serve_cached('other/private');
    await waitUntil(function() { return !!release; }, { timeout: 2000 });
    boardDetailCache.invalidate('other/private'); // the save drops the cached copy
    release();
    await new RSVP.Promise(function(resolve) { setTimeout(resolve, 20); });
    assert.strictEqual(boardDetailCache.peek('other/private'), null, 'not cached');
    assert.deepEqual(pushes, [], 'not pushed to the store');
  });

  // Finding 4: the prefetches' refusal handlers judge only answers from the session that asked.
  test('a prefetch refusal that lands after a sign-out does not drop the next session\'s copy', async function(assert) {
    var rejects = [];
    answer = function() { return new RSVP.Promise(function(resolve, reject) { rejects.push(function() { reject(denied); }); }); };
    boardDetailCache.prefetch_linked({ id: '2_6', key: 'other/parent', buttons: [{ id: 1, label: 'go', load_board: { id: '2_5', key: 'other/child' } }] });
    boardDetailCache.prefetch_boards(['other/sister']);
    await waitUntil(function() { return rejects.length >= 2; }, { timeout: 2000 });
    boardDetailCache.clear();
    boardDetailCache.set({ id: '2_5', key: 'other/child', buttons: [] });
    boardDetailCache.set({ id: '2_7', key: 'other/sister', buttons: [] });
    rejects.forEach(function(reject) { reject(); });
    await new RSVP.Promise(function(resolve) { setTimeout(resolve, 20); });
    assert.ok(boardDetailCache.peek('other/child'), 'the linked prefetch did not drop it');
    assert.ok(boardDetailCache.peek('other/sister'), 'nor did the set prefetch');
  });

  // Finding 3: the edit gate's fetch when no background fetch is on the way.
  test('latest_board asks the server when nothing is on the way', async function(assert) {
    answer = function() { return RSVP.resolve({ board: { id: '2_1', key: 'other/private', name: 'Server', buttons: [] } }); };
    var data = await boardDetailCache.latest_board('other/private');
    assert.strictEqual(data.board.name, 'Server');
    assert.strictEqual(requests.length, 1, 'one request');
  });
});
