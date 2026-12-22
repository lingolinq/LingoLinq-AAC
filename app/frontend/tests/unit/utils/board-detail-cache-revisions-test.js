import { module, test } from 'qunit';
import RSVP from 'rsvp';
import EmberObject from '@ember/object';
import boardDetailCache from 'frontend/utils/board_detail_cache';
import { setupTest } from '../../helpers';
import { chainPersistenceAjax, persistenceTarget, stubOnPersistence } from '../../helpers/persistence-stub';
import { restoreStubs, stub } from '../../helpers/jasmine';
import LingoLinq from 'frontend/app';
import { waitUntil } from '@ember/test-helpers';
import capabilities from 'frontend/utils/capabilities';

/* Stage B of the board cache work (docs/task-management/2026-12-04_basic-save-board-cache.md): a cached board in the
 * home, sidebar or starred sets stays usable until the server reports a new current_revision for it
 * (GET /api/v1/users/:id/board_revisions, app/controllers/api/users_controller.rb:767-823, a live read of id and key ->
 * current_revision). Boards the server did not report keep the 5-minute rule. The check runs in the background; its
 * answer is dropped if the cache was cleared (sign-out) while it was on the way. */
module('Unit | Utility | board_detail_cache revisions', function(hooks) {
  setupTest(hooks);

  var requests, answer, real_now;
  hooks.beforeEach(function() {
    boardDetailCache.clear();
    requests = [];
    answer = function() { return RSVP.resolve({}); };
    real_now = Date.now;
    var target = persistenceTarget();
    var priorGet = (target && typeof target.get === 'function') ? target.get.bind(target) : null;
    stubOnPersistence('get', function(key) {
      if (key === 'online') { return true; }
      return priorGet ? priorGet(key) : undefined;
    });
    chainPersistenceAjax(function(url) {
      if (/\/board_revisions/.test(url)) { requests.push(url); return answer(url); }
      return undefined;
    });
  });
  hooks.afterEach(function() {
    Date.now = real_now;
    boardDetailCache.clear();
    restoreStubs();
  });

  function later(minutes) { Date.now = function() { return real_now() + minutes * 60 * 1000; }; }
  var user = EmberObject.create({ id: '1_5', user_name: 'example' });

  test('a confirmed board stays usable past its own 5 minutes while the last check is under 5 minutes old', async function(assert) {
    boardDetailCache.set({ id: '1_20', key: 'example/home', current_revision: 'r1', buttons: [] });
    answer = function() { return RSVP.resolve({ '1_20': 'r1', 'example/home': 'r1' }); };
    later(4);
    await boardDetailCache.check_revisions(user, { force: true });
    later(8);
    assert.ok(boardDetailCache.get('example/home'), '8 minutes after it was fetched, 4 after the check: served, by address');
    assert.ok(boardDetailCache.get('1_20'), 'and by id');
    assert.strictEqual(requests.length, 1, 'one request');
    assert.ok(/\/api\/v1\/users\/1_5\/board_revisions/.test(requests[0]), 'asks about this user\'s sets');
    later(10);
    assert.strictEqual(boardDetailCache.get('example/home'), null, 'no check for 6 minutes: the confirmation has lapsed');
  });

  test('a board whose revision changed leaves the cache, even inside 5 minutes', async function(assert) {
    boardDetailCache.set({ id: '1_20', key: 'example/home', current_revision: 'r1', buttons: [] });
    boardDetailCache.set({ id: '1_21', key: 'example/food', current_revision: 'f1', buttons: [] });
    answer = function() { return RSVP.resolve({ '1_20': 'r2', 'example/home': 'r2', '1_21': 'f1', 'example/food': 'f1' }); };
    var result = await boardDetailCache.check_revisions(user, { force: true });
    assert.strictEqual(boardDetailCache.peek('example/home'), null, 'the changed board is gone');
    assert.ok(boardDetailCache.get('example/food'), 'the unchanged board stays');
    assert.deepEqual(result.dropped, ['1_20'], 'the result names what was dropped');
  });

  test('a board the server did not report keeps the 5-minute rule', async function(assert) {
    boardDetailCache.set({ id: '1_90', key: 'public/other', current_revision: 'p1', buttons: [] });
    answer = function() { return RSVP.resolve({ '1_20': 'r1' }); };
    await boardDetailCache.check_revisions(user, { force: true });
    later(4);
    assert.ok(boardDetailCache.get('public/other'), 'served inside 5 minutes');
    later(6);
    assert.strictEqual(boardDetailCache.get('public/other'), null, 'expired after 5 minutes');
  });

  test('a copy with no revision is never confirmed', async function(assert) {
    boardDetailCache.set({ id: '1_20', key: 'example/home', buttons: [] });
    answer = function() { return RSVP.resolve({ '1_20': 'r1', 'example/home': 'r1' }); };
    await boardDetailCache.check_revisions(user, { force: true });
    later(6);
    assert.strictEqual(boardDetailCache.get('example/home'), null, 'falls back to the 5-minute rule');
  });

  test('a check answered after a sign-out changes nothing', async function(assert) {
    var release;
    answer = function() { return new RSVP.Promise(function(resolve) { release = resolve; }); };
    boardDetailCache.set({ id: '1_20', key: 'example/home', current_revision: 'r1', buttons: [] });
    var pending = boardDetailCache.check_revisions(user, { force: true });
    boardDetailCache.clear();
    boardDetailCache.set({ id: '1_20', key: 'example/home', current_revision: 'r1', buttons: [] });
    release({ '1_20': 'r1', 'example/home': 'r1' });
    await pending;
    later(6);
    assert.strictEqual(boardDetailCache.get('example/home'), null, 'the old answer confirmed nothing');
  });

  test('a failed check does not extend the last confirmation', async function(assert) {
    boardDetailCache.set({ id: '1_20', key: 'example/home', current_revision: 'r1', buttons: [] });
    answer = function() { return RSVP.resolve({ '1_20': 'r1', 'example/home': 'r1' }); };
    await boardDetailCache.check_revisions(user, { force: true });
    later(3);
    answer = function() { return RSVP.reject({ status: 500 }); };
    await boardDetailCache.check_revisions(user, { force: true });
    assert.ok(boardDetailCache.get('example/home'), 'still confirmed 3 minutes after the last good check');
    later(6);
    assert.strictEqual(boardDetailCache.get('example/home'), null, 'lapsed 6 minutes after it, despite the failed check');
  });

  test('after a failed check, the next one waits a minute', async function(assert) {
    answer = function() { return RSVP.reject({ status: 500 }); };
    await boardDetailCache.check_revisions(user, { force: true });
    await boardDetailCache.check_revisions(user);
    assert.strictEqual(requests.length, 1, 'no second request straight after a failure');
    later(2);
    await boardDetailCache.check_revisions(user);
    assert.strictEqual(requests.length, 2, 'asks again after a minute');
  });

  test('without force, one check per 5 minutes', async function(assert) {
    answer = function() { return RSVP.resolve({}); };
    await boardDetailCache.check_revisions(user, { force: true });
    await boardDetailCache.check_revisions(user);
    assert.strictEqual(requests.length, 1, 'the second call inside 5 minutes makes no request');
    later(6);
    await boardDetailCache.check_revisions(user);
    assert.strictEqual(requests.length, 2, 'after 5 minutes it asks again');
  });

  // Lows from the adversarial review of the review fixes.
  // On Data Saver or 2G the gap stays 4 minutes (Traci, 2026-12-12: kept for that case when the normal gap became 2
  // minutes; the 2-minute case is in board-detail-cache-freshness-test.js).
  test('without force, the check runs again after 4 minutes, before confirmations lapse', async function(assert) {
    stub(capabilities, 'constrained_connection', function() { return true; });
    await boardDetailCache.check_revisions(user, { force: true });
    later(3);
    await boardDetailCache.check_revisions(user);
    assert.strictEqual(requests.length, 1, 'not after 3 minutes');
    later(4.1);
    await boardDetailCache.check_revisions(user);
    assert.strictEqual(requests.length, 2, 'after 4 minutes');
  });

  test('a clock moved back does not keep a confirmation or put off the next check', async function(assert) {
    boardDetailCache.set({ id: '1_20', key: 'example/home', current_revision: 'r1', buttons: [] });
    answer = function() { return RSVP.resolve({ '1_20': 'r1', 'example/home': 'r1' }); };
    later(10);
    await boardDetailCache.check_revisions(user, { force: true });
    later(7);
    assert.strictEqual(boardDetailCache.get('example/home'), null, 'the check is now in the future: not a confirmation');
    await boardDetailCache.check_revisions(user);
    assert.strictEqual(requests.length, 2, 'the next check is not put off by the jump');
  });

  // Traci 2026-12-06, the industry pattern (stale-while-revalidate): within a session a cached board opens at once at any
  // age; a copy past 5 minutes is checked in the background (the revisions check for boards it covers, a quiet fetch for
  // the rest), and a changed board is replaced for the next open.
  test('serve_cached: a board past 5 minutes opens at once and is fetched again in the background', async function(assert) {
    var shows = [];
    chainPersistenceAjax(function(url) {
      if (/\/api\/v1\/boards\/public\/other$/.test(url)) { shows.push(url); return RSVP.resolve({ board: { id: '1_90', key: 'public/other', current_revision: 'p2', buttons: [] } }); }
      return undefined;
    });
    boardDetailCache.set({ id: '1_90', key: 'public/other', current_revision: 'p1', buttons: [] });
    later(31);
    var raw = boardDetailCache.serve_cached('public/other');
    assert.strictEqual((raw || {}).current_revision, 'p1', 'the session copy, at once');
    assert.strictEqual(shows.length, 1, 'one background request');
    await waitUntil(function() { return (boardDetailCache.peek('public/other') || {}).current_revision === 'p2'; }, { timeout: 2000 });
    assert.strictEqual(boardDetailCache.serve_cached('public/other').current_revision, 'p2', 'the next open has the server copy');
    assert.strictEqual(shows.length, 1, 'no second request for a copy just fetched');
  });

  // Review of #1470, M1 (2026-12-07): a named board is left to the check while it works; while it fails, see the next test.
  test('serve_cached: a board the last answer named is left to the revisions check while that check works', async function(assert) {
    var shows = [];
    chainPersistenceAjax(function(url) { if (/\/api\/v1\/boards\/example\/home$/.test(url)) { shows.push(url); return RSVP.resolve({}); } return undefined; });
    boardDetailCache.set({ id: '1_20', key: 'example/home', current_revision: 'r1', buttons: [] });
    answer = function() { return RSVP.resolve({ '1_20': 'r1', 'example/home': 'r1' }); };
    await boardDetailCache.check_revisions(user, { force: true });
    later(31);
    assert.ok(boardDetailCache.serve_cached('example/home'), 'opens at once');
    assert.strictEqual(shows.length, 0, 'no board request');
  });

  test('M1: while the revisions check fails, a named board past 5 minutes is fetched in the background', async function(assert) {
    var shows = [];
    chainPersistenceAjax(function(url) { if (/\/api\/v1\/boards\/example\/home$/.test(url)) { shows.push(url); return RSVP.resolve({}); } return undefined; });
    boardDetailCache.set({ id: '1_20', key: 'example/home', current_revision: 'r1', buttons: [] });
    answer = function() { return RSVP.resolve({ '1_20': 'r1', 'example/home': 'r1' }); };
    await boardDetailCache.check_revisions(user, { force: true });
    answer = function() { return RSVP.reject({ fakeXHR: { status: 503 } }); };
    later(2);
    await boardDetailCache.check_revisions(user, { force: true });
    later(31);
    assert.ok(boardDetailCache.serve_cached('example/home'), 'opens at once');
    assert.strictEqual(shows.length, 1, 'checked in the background, as the revisions check cannot');
  });

  test('M2: offline, a copy past 5 minutes is not served, so the route compares it with the device copy', async function(assert) {
    var shows = [];
    chainPersistenceAjax(function(url) { if (/\/api\/v1\/boards\//.test(url)) { shows.push(url); return RSVP.resolve({}); } return undefined; });
    stubOnPersistence('get', function(key) { return key === 'online' ? false : undefined; });
    boardDetailCache.set({ id: '1_90', key: 'public/other', current_revision: 'p1', buttons: [] });
    assert.ok(boardDetailCache.serve_cached('public/other'), 'a copy under 5 minutes old is served offline');
    later(6);
    assert.strictEqual(boardDetailCache.serve_cached('public/other'), null, 'an older one is left to the offline path');
    assert.ok(boardDetailCache.peek('public/other'), 'and stays in memory for that path to compare');
    assert.strictEqual(shows.length, 0, 'no request offline');
  });

  test('serve_cached: a fresh copy makes no request, and a dropped copy is not served', async function(assert) {
    var shows = [];
    chainPersistenceAjax(function(url) { if (/\/api\/v1\/boards\/public\/fresh$/.test(url)) { shows.push(url); return RSVP.resolve({}); } return undefined; });
    boardDetailCache.set({ id: '1_91', key: 'public/fresh', current_revision: 'q1', buttons: [] });
    assert.ok(boardDetailCache.serve_cached('public/fresh'), 'fresh copy served');
    assert.strictEqual(shows.length, 0, 'no request');
    boardDetailCache.invalidate('public/fresh');
    assert.strictEqual(boardDetailCache.serve_cached('public/fresh'), null, 'a dropped copy is gone');
  });

  // F5 (low findings): a check that failed because the network dropped lets one reconnect ask again at once, like the
  // sync's reconnect rule (#1229); a second reconnect inside the same minute, and a server error, do not.
  test('F5: a reconnect right after a check failed on the network asks again, once', async function(assert) {
    answer = function() { return RSVP.reject({ fakeXHR: { status: 0 } }); };
    await boardDetailCache.check_revisions(user, { force: true });
    later(0.2);
    await boardDetailCache.check_revisions(user, { reconnect: true });
    assert.strictEqual(requests.length, 2, 'the reconnect did not wait out the minute');
    later(0.4);
    await boardDetailCache.check_revisions(user, { reconnect: true });
    assert.strictEqual(requests.length, 2, 'a second reconnect in the same minute did not ask again');
  });

  test('F5: a reconnect after a server error waits out the minute', async function(assert) {
    answer = function() { return RSVP.reject({ fakeXHR: { status: 500 } }); };
    await boardDetailCache.check_revisions(user, { force: true });
    later(0.2);
    await boardDetailCache.check_revisions(user, { reconnect: true });
    assert.strictEqual(requests.length, 1, 'no request: the server answered, with an error');
  });

  // Proposal review F3: a background answer older than the copy the cache kept (a refresh or a save landed first) does not
  // go into the store over the newer record.
  test('a background answer older than the kept copy is not pushed to the store', async function(assert) {
    var pushes = [];
    stub(LingoLinq, 'store', { normalize: function(type, data) { return data; }, push: function(data) { pushes.push(data); } });
    var release;
    chainPersistenceAjax(function(url) {
      if (/\/api\/v1\/boards\/public\/other$/.test(url)) { return new RSVP.Promise(function(resolve) { release = function() { resolve({ board: { id: '1_90', key: 'public/other', current_revision: 'p1', buttons: [] } }); }; }); }
      return undefined;
    });
    boardDetailCache.set({ id: '1_90', key: 'public/other', current_revision: 'p1', buttons: [] });
    later(31);
    boardDetailCache.serve_cached('public/other');
    boardDetailCache.set({ id: '1_90', key: 'public/other', current_revision: 'p2', buttons: [] }, { force: true }); // a refresh or save landed first
    release();
    await waitUntil(function() { return true; });
    await new RSVP.Promise(function(resolve) { setTimeout(resolve, 20); });
    assert.strictEqual(boardDetailCache.peek('public/other').current_revision, 'p2', 'the newer copy stays');
    assert.deepEqual(pushes, [], 'nothing older pushed to the store');
  });

  // Adversarial review of the Basic gate (2026-12-07), finding 1: a copy under 5 minutes old is not marked by age, but once the
  // check proves the board changed and drops it, the record still on screen holds the old data: it is marked, at no request.
  test('a board the revisions check drops marks its store record as an old copy', async function(assert) {
    var store = this.owner.lookup('service:store');
    stub(LingoLinq, 'store', store);
    var raw = { id: '1_20', key: 'example/home', current_revision: 'r1', buttons: [] };
    boardDetailCache.set(raw);
    var rec = store.push(store.normalize('board', JSON.parse(JSON.stringify(raw))));
    answer = function() { return RSVP.resolve({ '1_20': 'r2', 'example/home': 'r2' }); };
    await boardDetailCache.check_revisions(user, { force: true });
    assert.strictEqual(boardDetailCache.peek('example/home'), null, 'dropped from the cache');
    assert.true(rec.get('served_stale'), 'its record is marked, so the Basic write gate asks for the latest version');
  });

  test('copy_is_old: by age only, whatever the revisions check confirmed', async function(assert) {
    boardDetailCache.set({ id: '1_20', key: 'example/home', current_revision: 'r1', buttons: [] });
    answer = function() { return RSVP.resolve({ '1_20': 'r1', 'example/home': 'r1' }); };
    assert.false(boardDetailCache.copy_is_old('example/home'), 'fetched just now');
    later(4);
    await boardDetailCache.check_revisions(user, { force: true });
    later(6);
    assert.ok(boardDetailCache.get('example/home'), 'confirmed, so usable');
    assert.true(boardDetailCache.copy_is_old('example/home'), 'but fetched 6 minutes ago: may be old');
  });

  // Low 6: an old root-only copy still warms its tree when opened, and a background refresh keeps the mark.
  test('an old root-only copy still counts as root-only, and a background refresh keeps the mark', async function(assert) {
    chainPersistenceAjax(function(url) {
      if (/\/api\/v1\/boards\/public\/root$/.test(url)) { return RSVP.resolve({ board: { id: '1_95', key: 'public/root', current_revision: 'q2', buttons: [] } }); }
      return undefined;
    });
    boardDetailCache.set({ id: '1_95', key: 'public/root', current_revision: 'q1', buttons: [] }, { root_only: true });
    later(31);
    assert.true(boardDetailCache.is_root_only('public/root'), 'old, still root-only');
    boardDetailCache.serve_cached('public/root');
    await waitUntil(function() { return boardDetailCache.peek('public/root').current_revision === 'q2'; }, { timeout: 2000 });
    assert.true(boardDetailCache.is_root_only('public/root'), 'the refreshed copy keeps the mark');
  });

  test('offline, no request is made', async function(assert) {
    restoreStubs();
    stubOnPersistence('get', function(key) { return key === 'online' ? false : undefined; });
    chainPersistenceAjax(function(url) { if (/board_revisions/.test(url)) { requests.push(url); return RSVP.resolve({}); } return undefined; });
    await boardDetailCache.check_revisions(user, { force: true });
    assert.strictEqual(requests.length, 0);
  });
});
