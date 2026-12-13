import { module, test } from 'qunit';
import RSVP from 'rsvp';
import EmberObject from '@ember/object';
import boardDetailCache from 'frontend/utils/board_detail_cache';
import capabilities from 'frontend/utils/capabilities';
import { setupTest } from '../../helpers';
import { chainPersistenceAjax, persistenceTarget, stubOnPersistence } from '../../helpers/persistence-stub';
import { restoreStubs, stub } from '../../helpers/jasmine';

/* Stage E (docs/task-management/2026-12-12_board-freshness-root-first.md): the revisions check runs every 2 minutes at
 * most (4 on Data Saver or 2G), tells listeners which boards changed so the board pages can update the one on screen,
 * and reports how old its last answer is, so a board page can check again before serving a cached copy. */
module('Unit | Utility | board_detail_cache freshness', function(hooks) {
  setupTest(hooks);

  var requests, answer, real_now, unsubscribers;
  hooks.beforeEach(function() {
    boardDetailCache.clear();
    requests = [];
    unsubscribers = [];
    answer = function() { return RSVP.resolve({}); };
    real_now = Date.now;
    stub(capabilities, 'constrained_connection', function() { return false; }); // pinned, not inherited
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
    unsubscribers.forEach(function(off) { off(); });
    Date.now = real_now;
    boardDetailCache.clear();
    restoreStubs();
  });

  function later(minutes) { Date.now = function() { return real_now() + minutes * 60 * 1000; }; }
  function listen(fn) { unsubscribers.push(boardDetailCache.on_changed(fn)); }
  var user = EmberObject.create({ id: '1_5', user_name: 'example' });

  test('without force, the check runs again after 2 minutes', async function(assert) {
    await boardDetailCache.check_revisions(user, { force: true });
    later(1.5);
    await boardDetailCache.check_revisions(user);
    assert.strictEqual(requests.length, 1, 'not after a minute and a half');
    later(2.1);
    await boardDetailCache.check_revisions(user);
    assert.strictEqual(requests.length, 2, 'after 2 minutes');
    assert.strictEqual(boardDetailCache.revisions_gap(), 2 * 60 * 1000, 'the gap is 2 minutes');
  });

  test('on Data Saver or 2G the gap is 4 minutes', async function(assert) {
    stub(capabilities, 'constrained_connection', function() { return true; });
    assert.strictEqual(boardDetailCache.revisions_gap(), 4 * 60 * 1000, 'the gap is 4 minutes');
    await boardDetailCache.check_revisions(user, { force: true });
    later(3);
    await boardDetailCache.check_revisions(user);
    assert.strictEqual(requests.length, 1, 'not after 3 minutes');
    later(4.1);
    await boardDetailCache.check_revisions(user);
    assert.strictEqual(requests.length, 2, 'after 4 minutes');
  });

  test('listeners hear which boards changed, once per answer', async function(assert) {
    boardDetailCache.set({ id: '1_20', key: 'example/home', current_revision: 'r1', buttons: [] });
    boardDetailCache.set({ id: '1_21', key: 'example/food', current_revision: 'f1', buttons: [] });
    var heard = [];
    listen(function(ids) { heard.push(ids); });
    answer = function() { return RSVP.resolve({ '1_20': 'r2', 'example/home': 'r2', '1_21': 'f1', 'example/food': 'f1' }); };
    var result = await boardDetailCache.check_revisions(user, { force: true });
    assert.deepEqual(result.dropped, ['1_20'], 'the check reports the changed board');
    assert.deepEqual(heard, [['1_20']], 'the listener heard it once, and not the unchanged board');
  });

  test('no change, no call; and an unsubscribed listener hears nothing', async function(assert) {
    boardDetailCache.set({ id: '1_20', key: 'example/home', current_revision: 'r1', buttons: [] });
    var heard = 0;
    var off = boardDetailCache.on_changed(function() { heard += 1; });
    answer = function() { return RSVP.resolve({ '1_20': 'r1', 'example/home': 'r1' }); };
    await boardDetailCache.check_revisions(user, { force: true });
    assert.strictEqual(heard, 0, 'nothing changed: not called');
    off();
    answer = function() { return RSVP.resolve({ '1_20': 'r2', 'example/home': 'r2' }); };
    await boardDetailCache.check_revisions(user, { force: true });
    assert.strictEqual(heard, 0, 'unsubscribed: not called');
  });

  test('a listener that throws does not stop the others or the check', async function(assert) {
    boardDetailCache.set({ id: '1_20', key: 'example/home', current_revision: 'r1', buttons: [] });
    var heard = [];
    listen(function() { throw new Error('boom'); });
    listen(function(ids) { heard.push(ids); });
    answer = function() { return RSVP.resolve({ '1_20': 'r2', 'example/home': 'r2' }); };
    var result = await boardDetailCache.check_revisions(user, { force: true });
    assert.true(result.checked, 'the check finished');
    assert.deepEqual(heard, [['1_20']], 'the second listener still heard');
  });

  test('an answer that arrives after sign-out tells no one', async function(assert) {
    boardDetailCache.set({ id: '1_20', key: 'example/home', current_revision: 'r1', buttons: [] });
    var heard = 0;
    listen(function() { heard += 1; });
    var release;
    answer = function() { return new RSVP.Promise(function(resolve) { release = resolve; }); };
    var pending = boardDetailCache.check_revisions(user, { force: true });
    boardDetailCache.clear();
    release({ '1_20': 'r2', 'example/home': 'r2' });
    await pending;
    assert.strictEqual(heard, 0, 'not called for the signed-out session');
  });

  test('revisions_answer_age: Infinity before any answer, then the time since it', async function(assert) {
    assert.strictEqual(boardDetailCache.revisions_answer_age(), Infinity, 'no answer yet');
    await boardDetailCache.check_revisions(user, { force: true });
    later(1);
    var age = boardDetailCache.revisions_answer_age();
    assert.true(age >= 59 * 1000, 'about a minute old (at least 59 s): ' + age);
    assert.true(age <= 61 * 1000, 'about a minute old (at most 61 s): ' + age);
    boardDetailCache.clear();
    assert.strictEqual(boardDetailCache.revisions_answer_age(), Infinity, 'after sign-out, none again');
  });

  // Round-2 review N2: copy_age decides whether a board route waits for an answer (a copy fetched after the last answer
  // does not wait, utils/board_freshness.js check_before_serving).
  test('copy_age: Infinity with no copy, then the time since the copy was fetched, by key or by id', function(assert) {
    assert.strictEqual(boardDetailCache.copy_age('example/home'), Infinity, 'no copy');
    boardDetailCache.set({ id: '1_20', key: 'example/home', current_revision: 'r1', buttons: [] });
    later(3);
    var age = boardDetailCache.copy_age('example/home');
    assert.true(age >= 179 * 1000, 'about 3 minutes old (at least 179 s): ' + age);
    assert.true(age <= 181 * 1000, 'about 3 minutes old (at most 181 s): ' + age);
    assert.true(Math.abs(boardDetailCache.copy_age('1_20') - age) < 1000, 'the same copy by its id');
    boardDetailCache.set({ id: '1_20', key: 'example/home', current_revision: 'r2', buttons: [] }, { force: true });
    assert.true(boardDetailCache.copy_age('example/home') < 1000, 'a new copy starts again at 0');
  });
});
