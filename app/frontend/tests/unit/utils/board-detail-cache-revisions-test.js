import { module, test } from 'qunit';
import RSVP from 'rsvp';
import EmberObject from '@ember/object';
import boardDetailCache from 'frontend/utils/board_detail_cache';
import { setupTest } from '../../helpers';
import { chainPersistenceAjax, persistenceTarget, stubOnPersistence } from '../../helpers/persistence-stub';
import { restoreStubs } from '../../helpers/jasmine';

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
  test('without force, the check runs again after 4 minutes, before confirmations lapse', async function(assert) {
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

  // Modern idle tap (Traci 2026-12-06): after more than 5 idle minutes a tap found the board lapsed before the check
  // it starts could answer, and fetched it again. await_confirmation lets the route wait (1 s at most) for that answer.
  test('await_confirmation: a lapsed board the last answer named is usable once the check on the way confirms it', async function(assert) {
    boardDetailCache.set({ id: '1_20', key: 'example/home', current_revision: 'r1', buttons: [] });
    answer = function() { return RSVP.resolve({ '1_20': 'r1', 'example/home': 'r1' }); };
    await boardDetailCache.check_revisions(user, { force: true });
    later(6);
    assert.strictEqual(boardDetailCache.get('example/home'), null, 'lapsed after 6 idle minutes');
    var release;
    answer = function() { return new RSVP.Promise(function(resolve) { release = function() { resolve({ '1_20': 'r1', 'example/home': 'r1' }); }; }); };
    boardDetailCache.check_revisions(user);
    var waiting = boardDetailCache.await_confirmation('example/home');
    release();
    await waiting;
    assert.ok(boardDetailCache.get('example/home'), 'confirmed again: served from the cache');
  });

  test('await_confirmation: a lapsed board the last answer did not name does not wait', async function(assert) {
    boardDetailCache.set({ id: '1_90', key: 'public/other', current_revision: 'p1', buttons: [] });
    answer = function() { return RSVP.resolve({ '1_20': 'r1' }); };
    await boardDetailCache.check_revisions(user, { force: true });
    later(6);
    answer = function() { return new RSVP.Promise(function() {}); };
    boardDetailCache.check_revisions(user);
    var started = performance.now();
    await boardDetailCache.await_confirmation('public/other');
    assert.ok(performance.now() - started < 300, 'answered at once: the check cannot confirm it');
  });

  test('await_confirmation: a check that does not answer is waited for about a second at most', async function(assert) {
    boardDetailCache.set({ id: '1_20', key: 'example/home', current_revision: 'r1', buttons: [] });
    answer = function() { return RSVP.resolve({ '1_20': 'r1', 'example/home': 'r1' }); };
    await boardDetailCache.check_revisions(user, { force: true });
    later(6);
    answer = function() { return new RSVP.Promise(function() {}); };
    boardDetailCache.check_revisions(user);
    var started = performance.now();
    await boardDetailCache.await_confirmation('example/home');
    var took = performance.now() - started;
    assert.ok(took >= 800, 'waited for the check (' + Math.round(took) + ' ms)');
    assert.ok(took < 2000, 'then gave up after about a second');
  });

  test('offline, no request is made', async function(assert) {
    restoreStubs();
    stubOnPersistence('get', function(key) { return key === 'online' ? false : undefined; });
    chainPersistenceAjax(function(url) { if (/board_revisions/.test(url)) { requests.push(url); return RSVP.resolve({}); } return undefined; });
    await boardDetailCache.check_revisions(user, { force: true });
    assert.strictEqual(requests.length, 0);
  });
});
