import { module, test } from 'qunit';
import * as QUnit from 'qunit';
import RSVP from 'rsvp';
import EmberObject from '@ember/object';
import { check_before_serving, in_place_allowed, is_quiet, signals, watch, stop_all_watchers, timers, CHECK_ON_OPEN_MS, QUIET_MS, QUIET_RETRY_MS, TICK_MS } from 'frontend/utils/board_freshness';
import { restoreStubs, stub, stopBoardFreshnessWatchers } from '../../helpers/jasmine';
import { recordOwnerGoneSkips } from '../../helpers/owner-gone';
import { signals as quiet_signals, QUIET_MS as QUIET_MOMENT_MS } from 'frontend/utils/quiet_moment';

/* Stage E (docs/task-management/2026-12-12_board-freshness-root-first.md): a board page checks for a newer version
 * before serving a cached copy (at most 1 s), watches for changes while open, and updates the board on screen only
 * at a quiet moment. The module's timers run on a hand-driven clock here (its `timers` seam), and the board cache is
 * a fake with the same four methods the module calls. */
module('Unit | Utility | board_freshness', function(hooks) {
  var clock;
  hooks.beforeEach(function() {
    clock = { next: 1, pending: [] };
    stub(timers, 'set', function(fn, ms) { var t = { id: clock.next++, fn: fn, ms: ms }; clock.pending.push(t); return t.id; });
    stub(timers, 'clear', function(id) { clock.pending = clock.pending.filter(function(t) { return t.id !== id; }); });
    // No finger down, no dialog, no scanning, no tour step, unless a test says so.
    stub(signals, 'pressing', function() { return false; });
    stub(signals, 'dialog_open', function() { return false; });
    stub(signals, 'scanning', function() { return false; });
    stub(signals, 'tour_open', function() { return false; });
  });
  hooks.afterEach(function() {
    stop_all_watchers();
    restoreStubs();
  });

  // Runs every pending timer with this delay once (the ones it schedules wait for the next call).
  function fire(ms) {
    var due = clock.pending.filter(function(t) { return t.ms === ms; });
    clock.pending = clock.pending.filter(function(t) { return t.ms !== ms; });
    due.forEach(function(t) { t.fn(); });
    return due.length;
  }
  function delays() { return clock.pending.map(function(t) { return t.ms; }); }

  function fakeCache(opts) {
    opts = opts || {};
    var listeners = [];
    return {
      checks: 0,
      age: opts.age === undefined ? Infinity : opts.age,
      copy: opts.copy === undefined ? Infinity : opts.copy,
      answer: opts.answer,
      revisions_answer_age: function() { return this.age; },
      copy_age: function() { return this.copy; },
      revisions_gap: function() { return 2 * 60 * 1000; },
      check_revisions: function() { this.checks++; return this.answer || RSVP.resolve({ checked: true, dropped: [] }); },
      on_changed: function(fn) {
        listeners.push(fn);
        return function() { listeners = listeners.filter(function(f) { return f !== fn; }); };
      },
      emit: function(ids) { listeners.slice().forEach(function(fn) { fn(ids); }); },
      listener_count: function() { return listeners.length; }
    };
  }
  function quietOwner() { return EmberObject.create({ edit_mode: false, button_list: [], last_activation: 0 }); }
  var user = { id: '1_5' };

  test('check_before_serving: without a cached copy it starts the check and does not wait', function(assert) {
    var cache = fakeCache({ answer: new RSVP.Promise(function() {}) });
    assert.strictEqual(check_before_serving(cache, user, false), null, 'nothing to wait for: the page serves synchronously');
    assert.strictEqual(cache.checks, 1, 'the background check still starts');
    assert.deepEqual(delays(), [], 'no wait was scheduled');
  });

  test('check_before_serving: with a recent answer it does not wait', function(assert) {
    var cache = fakeCache({ age: 30 * 1000, answer: new RSVP.Promise(function() {}) });
    assert.strictEqual(check_before_serving(cache, user, true), null, 'nothing to wait for: the page serves synchronously');
    assert.strictEqual(cache.checks, 1, 'the usual background check starts');
    assert.deepEqual(delays(), [], 'no wait was scheduled');
  });

  test('check_before_serving: with a cached copy and an old answer it waits for the new answer', async function(assert) {
    var answered;
    var cache = fakeCache({ age: 3 * 60 * 1000, answer: new RSVP.Promise(function(resolve) { answered = resolve; }) });
    var served = false;
    var waiting = check_before_serving(cache, user, true).then(function() { served = true; });
    assert.deepEqual(delays(), [CHECK_ON_OPEN_MS], 'the wait is capped at 1 s');
    await RSVP.resolve();
    assert.false(served, 'not served before the answer');
    answered({ checked: true, dropped: [] });
    await waiting;
    assert.true(served, 'served once the answer arrived');
    assert.deepEqual(delays(), [], 'the cap timer was cleared');
  });

  test('check_before_serving: no answer within 1 s serves the cached copy anyway', async function(assert) {
    var cache = fakeCache({ age: Infinity, answer: new RSVP.Promise(function() {}) });
    var served = false;
    var waiting = check_before_serving(cache, user, true).then(function() { served = true; });
    await RSVP.resolve();
    assert.false(served, 'still waiting');
    assert.strictEqual(fire(CHECK_ON_OPEN_MS), 1, 'the 1 s cap fired');
    await waiting;
    assert.true(served, 'served after the cap');
  });

  test('check_before_serving: a failed check serves the cached copy without waiting for the cap', async function(assert) {
    var cache = fakeCache({ age: Infinity, answer: RSVP.reject(new Error('offline')) });
    await check_before_serving(cache, user, true);
    assert.deepEqual(delays(), [], 'the cap timer was cleared');
  });

  test('is_quiet: only outside edit mode, with an empty sentence bar and no tap for 1.5 s', function(assert) {
    var now = 1000000;
    var owner = EmberObject.create({ edit_mode: false, button_list: [], last_activation: now - QUIET_MS });
    assert.true(is_quiet(owner, now), 'quiet');
    owner.set('last_activation', now - QUIET_MS + 1);
    assert.false(is_quiet(owner, now), 'a tap less than 1.5 s ago');
    owner.set('last_activation', null);
    owner.set('button_list', [{ label: 'want' }]);
    assert.false(is_quiet(owner, now), 'a sentence is being built');
    owner.set('button_list', []);
    owner.set('edit_mode', true);
    assert.false(is_quiet(owner, now), 'edit mode');
    assert.false(is_quiet(null, now), 'no app state');
  });

  test('watch: checks on every tick while the page is visible', function(assert) {
    var cache = fakeCache();
    watch({ owner: quietOwner(), cache: cache, user: function() { return user; }, current: function() { return { id: '1_1', key: 'example/home' }; }, refresh: function() {} });
    assert.deepEqual(delays(), [TICK_MS], 'a 15 s tick is scheduled');
    fire(TICK_MS);
    assert.strictEqual(cache.checks, 1, 'the tick asked the cache');
    assert.deepEqual(delays(), [TICK_MS], 'and scheduled the next tick');
    fire(TICK_MS);
    assert.strictEqual(cache.checks, 2, 'the next tick asked again');
  });

  test('watch: a change to the board on screen is applied at a quiet moment', function(assert) {
    var cache = fakeCache();
    var owner = quietOwner();
    var applied = 0;
    var refreshes = 0;
    watch({
      owner: owner, cache: cache, user: function() { return user; },
      current: function() { return { id: '1_1', key: 'example/home' }; },
      refresh: function(when_quiet) { refreshes++; when_quiet(function() { applied++; }); }
    });
    cache.emit(['1_9']);
    assert.strictEqual(refreshes, 0, 'a change to another board is ignored');
    owner.set('button_list', [{ label: 'want' }]);
    cache.emit(['1_1']);
    assert.strictEqual(refreshes, 0, 'not even fetched while a sentence is being built: it is fetched at the quiet moment (F1)');
    assert.strictEqual(applied, 0, 'not applied while a sentence is being built');
    assert.true(delays().includes(QUIET_RETRY_MS), 'it tries again in a second');
    fire(QUIET_RETRY_MS);
    assert.strictEqual(applied, 0, 'still not quiet');
    owner.set('button_list', []);
    fire(QUIET_RETRY_MS);
    assert.strictEqual(refreshes, 1, 'fetched once quiet');
    assert.strictEqual(applied, 1, 'applied once quiet');
    assert.false(delays().includes(QUIET_RETRY_MS), 'no further retry');
  });

  test('watch: an update waits while the page says it is busy (the Modern editor)', function(assert) {
    var cache = fakeCache();
    var editing = true;
    var applied = 0;
    watch({
      owner: quietOwner(), cache: cache, user: function() { return user; },
      current: function() { return { id: '1_1', key: 'example/home' }; },
      busy: function() { return editing; },
      refresh: function(when_quiet) { when_quiet(function() { applied++; }); }
    });
    cache.emit(['1_1']);
    assert.strictEqual(applied, 0, 'not applied while editing');
    editing = false;
    fire(QUIET_RETRY_MS);
    assert.strictEqual(applied, 1, 'applied after the editor closed');
  });

  test('watch: a change matched by board key is applied too', function(assert) {
    var cache = fakeCache();
    var applied = 0;
    watch({
      owner: quietOwner(), cache: cache, user: function() { return user; },
      current: function() { return { id: '1_1', key: 'example/home' }; },
      refresh: function(when_quiet) { when_quiet(function() { applied++; }); }
    });
    cache.emit(['example/home']);
    assert.strictEqual(applied, 1, 'applied at once when already quiet');
  });

  test('watch: an update is dropped once the page shows another board', function(assert) {
    var cache = fakeCache();
    var owner = quietOwner();
    var on_screen = { id: '1_1', key: 'example/home' };
    var pending_apply;
    var applied = 0;
    watch({
      owner: owner, cache: cache, user: function() { return user; },
      current: function() { return on_screen; },
      refresh: function(when_quiet) { pending_apply = function() { when_quiet(function() { applied++; }); }; }
    });
    cache.emit(['1_1']);
    on_screen = { id: '1_2', key: 'example/other' }; // the person opened another board while the fetch ran
    pending_apply();
    assert.strictEqual(applied, 0, 'the old board is not drawn over the new one');
    assert.false(delays().includes(QUIET_RETRY_MS), 'and nothing waits to retry');
  });

  test('watch: stop clears the tick, the retry and the listener', function(assert) {
    var cache = fakeCache();
    var owner = quietOwner();
    owner.set('edit_mode', true);
    var stop_watching = watch({
      owner: owner, cache: cache, user: function() { return user; },
      current: function() { return { id: '1_1', key: 'example/home' }; },
      refresh: function(when_quiet) { when_quiet(function() {}); }
    });
    cache.emit(['1_1']);
    assert.deepEqual(delays().sort(), [QUIET_RETRY_MS, TICK_MS].sort(), 'a tick and a retry are pending');
    stop_watching();
    assert.deepEqual(delays(), [], 'both timers cleared');
    assert.strictEqual(cache.listener_count(), 0, 'the listener is removed');
  });

  test('watch: work for a torn-down app stops', function(assert) {
    assert.expect(4);
    var cache = fakeCache();
    var owner = quietOwner();
    var refreshes = 0;
    watch({ owner: owner, cache: cache, user: function() { return user; }, current: function() { return { id: '1_1' }; }, refresh: function() { refreshes++; } });
    var skips = recordOwnerGoneSkips(owner);
    try {
      owner.destroy();
      fire(TICK_MS);
      cache.emit(['1_1']);
      assert.strictEqual(cache.checks, 0, 'the tick did not ask the cache');
      assert.strictEqual(refreshes, 0, 'no refresh for a torn-down app');
      assert.deepEqual(delays(), [], 'and did not schedule another');
      assert.true(skips.count >= 1, 'the skip was the guard');
    } finally {
      skips.restore();
    }
  });

  test('check_before_serving: a folder hop never waits (F5)', function(assert) {
    var cache = fakeCache({ age: 3 * 60 * 1000, copy: 5 * 60 * 1000, answer: new RSVP.Promise(function() {}) });
    var hop = { from: { name: 'user.board-detail.index' } };
    assert.strictEqual(check_before_serving(cache, user, true, { key: 'example/food', transition: hop }), null, 'a hop between boards serves at once');
    assert.strictEqual(check_before_serving(cache, user, true, { key: 'example/food', transition: { from: { name: 'board.index' } } }), null, 'a Basic hop too');
    assert.deepEqual(delays(), [], 'no wait was scheduled');
    assert.strictEqual(cache.checks, 2, 'the background check still starts');
  });

  test('check_before_serving: arriving from elsewhere with a copy older than the last answer waits', function(assert) {
    var cache = fakeCache({ age: 3 * 60 * 1000, copy: 5 * 60 * 1000, answer: new RSVP.Promise(function() {}) });
    var from_home = { from: { name: 'index' } };
    assert.notStrictEqual(check_before_serving(cache, user, true, { key: 'example/home', transition: from_home }), null, 'it waits');
    assert.deepEqual(delays(), [CHECK_ON_OPEN_MS], 'for at most 1 s');
  });

  test('check_before_serving: a copy fetched after the last answer does not wait (F5)', function(assert) {
    var cache = fakeCache({ age: 3 * 60 * 1000, copy: 60 * 1000, answer: new RSVP.Promise(function() {}) });
    assert.strictEqual(check_before_serving(cache, user, true, { key: 'example/home', transition: { from: { name: 'index' } } }), null, 'serves at once');
    assert.deepEqual(delays(), [], 'no wait was scheduled');
  });

  test('check_before_serving: pages waiting on the same check share one deadline (F5)', async function(assert) {
    var answered;
    var check = new RSVP.Promise(function(resolve) { answered = resolve; });
    var cache = fakeCache({ age: 3 * 60 * 1000, copy: 5 * 60 * 1000, answer: check });
    var first = check_before_serving(cache, user, true, { key: 'example/home' });
    var second = check_before_serving(cache, user, true, { key: 'example/home' });
    assert.strictEqual(second, first, 'the second page joins the first wait');
    assert.deepEqual(delays(), [CHECK_ON_OPEN_MS], 'one timer, not one per page');
    answered({ checked: true, dropped: [] });
    await first;
    assert.deepEqual(delays(), [], 'the timer was cleared');
  });

  test('is_quiet: not while a finger is down, a dialog is open or scanning runs (F3)', function(assert) {
    var now = 1000000;
    var owner = EmberObject.create({ edit_mode: false, button_list: [], last_activation: 0 });
    assert.true(is_quiet(owner, now), 'quiet');
    var down = true;
    stub(signals, 'pressing', function() { return down; });
    assert.false(is_quiet(owner, now), 'a finger is down');
    down = false;
    var open = true;
    stub(signals, 'dialog_open', function() { return open; });
    assert.false(is_quiet(owner, now), 'a dialog is open');
    open = false;
    stub(signals, 'scanning', function() { return true; });
    assert.false(is_quiet(owner, now), 'scanning runs');
  });

  // One quiet-moment rule for the whole app (utils/quiet_moment.js, PR #1563): a guided-tour step showing is not a
  // quiet moment, so a changed board does not move under a tour step that points at it.
  test('is_quiet: not while a guided-tour step is showing, the same rule as quiet_moment', function(assert) {
    var now = 1000000;
    var owner = EmberObject.create({ edit_mode: false, button_list: [], last_activation: 0 });
    var showing = false;
    stub(signals, 'tour_open', function() { return showing; });
    assert.true(is_quiet(owner, now), 'quiet');
    showing = true;
    assert.false(is_quiet(owner, now), 'a tour step is showing');
    assert.strictEqual(signals, quiet_signals, 'the signals are quiet_moment\'s, not a copy');
    assert.strictEqual(QUIET_MS, QUIET_MOMENT_MS, 'the same 1.5 s');
  });

  test('in_place_allowed: dwell and switch-scanning users never get an in-place update (F3)', function(assert) {
    assert.true(in_place_allowed(EmberObject.create({ currentUser: { preferences: { device: {} } } })), 'touch user');
    assert.false(in_place_allowed(EmberObject.create({ currentUser: { preferences: { device: { dwell: true } } } })), 'dwell');
    assert.false(in_place_allowed(EmberObject.create({ currentUser: { preferences: { device: { scanning: true } } } })), 'scanning');
    assert.false(in_place_allowed(null), 'no app state');
  });

  test('watch: a dwell user is not updated in place; the next open fetches the board (F3)', function(assert) {
    var cache = fakeCache();
    var owner = quietOwner();
    owner.set('currentUser', { preferences: { device: { dwell: true } } });
    var refreshes = 0;
    watch({ owner: owner, cache: cache, user: function() { return user; }, current: function() { return { id: '1_1', key: 'example/home' }; }, refresh: function() { refreshes++; } });
    cache.emit(['1_1']);
    fire(QUIET_RETRY_MS);
    assert.strictEqual(refreshes, 0, 'never fetched for an in-place update');
    assert.false(delays().includes(QUIET_RETRY_MS), 'and nothing waits to retry');
  });

  test('watch: when the moment ends during the fetch, the update is fetched again at the next quiet moment (F1)', function(assert) {
    var cache = fakeCache();
    var owner = quietOwner();
    var holds = [];
    var applied = [];
    watch({
      owner: owner, cache: cache, user: function() { return user; },
      current: function() { return { id: '1_1', key: 'example/home' }; },
      refresh: function(when_quiet) { var n = holds.length + 1; holds.push(function() { when_quiet(function() { applied.push(n); }); }); }
    });
    cache.emit(['1_1']);
    assert.strictEqual(holds.length, 1, 'fetched at once: the moment is quiet');
    owner.set('button_list', [{ label: 'want' }]); // a tap while the fetch ran
    holds[0]();
    assert.deepEqual(applied, [], 'the fetched copy is not drawn over a sentence in progress');
    owner.set('button_list', []);
    fire(QUIET_RETRY_MS);
    assert.strictEqual(holds.length, 2, 'fetched again at the next quiet moment, not the held copy');
    holds[1]();
    assert.deepEqual(applied, [2], 'the new fetch is drawn');
  });

  test('watch: a change that arrives during the fetch fetches again (F1)', function(assert) {
    var cache = fakeCache();
    var fetching = false;
    var holds = [];
    var applied = [];
    watch({
      owner: quietOwner(), cache: cache, user: function() { return user; },
      current: function() { return { id: '1_1', key: 'example/home' }; },
      // Like the pages: one fetch at a time (controllers/user/board-detail.js _update_on_screen).
      refresh: function(when_quiet) {
        if (fetching) { return; }
        fetching = true;
        var n = holds.length + 1;
        holds.push(function() { fetching = false; when_quiet(function() { applied.push(n); }); });
      }
    });
    cache.emit(['1_1']);
    cache.emit(['1_1']); // the board changed again while the first fetch ran
    holds[0]();
    assert.deepEqual(applied, [], 'the older fetch is not drawn');
    assert.strictEqual(holds.length, 2, 'it fetched again');
    holds[1]();
    assert.deepEqual(applied, [2], 'the newer fetch is drawn');
  });

  test('watch: a board loaded by its address is matched by its numeric id (F6)', function(assert) {
    var cache = fakeCache();
    var applied = 0;
    watch({
      owner: quietOwner(), cache: cache, user: function() { return user; },
      current: function() { return { id: 'example/home', key: 'example/home', actual_id: '1_1' }; },
      refresh: function(when_quiet) { when_quiet(function() { applied++; }); }
    });
    cache.emit(['1_1']);
    assert.strictEqual(applied, 1, 'the change list names the numeric id; the page still updates');
  });

  test('the harness stops every watcher before each test', function(assert) {
    var cache = fakeCache();
    watch({ owner: quietOwner(), cache: cache, user: function() { return user; }, current: function() { return {}; }, refresh: function() {} });
    watch({ owner: quietOwner(), cache: cache, user: function() { return user; }, current: function() { return {}; }, refresh: function() {} });
    assert.true((QUnit.config.globalHooks.beforeEach || []).includes(stopBoardFreshnessWatchers), 'registered as a global beforeEach hook');
    stopBoardFreshnessWatchers();
    assert.deepEqual(delays(), [], 'every tick cleared');
    assert.strictEqual(cache.listener_count(), 0, 'every listener removed');
  });

  // Round-2 review N6: a fetch that finds a newer change waiting calls the next attempt itself; a retry already
  // scheduled for that change must be replaced, not orphaned (its handle lost, so stop could not clear it).
  test('watch: a newer change during the fetch leaves one retry, and stop clears it', function(assert) {
    var cache = fakeCache();
    var owner = quietOwner();
    var holds = [];
    var stop_watch = watch({
      owner: owner, cache: cache, user: function() { return user; },
      current: function() { return { id: '1_1', key: 'example/home' }; },
      refresh: function(when_quiet) { holds.push(function() { when_quiet(function() { }); }); }
    });
    cache.emit(['1_1']);
    assert.strictEqual(holds.length, 1, 'fetching');
    owner.set('button_list', [{ label: 'want' }]);
    cache.emit(['1_1']); // changed again while a sentence is in progress: waits to retry
    holds[0](); // the first fetch lands: a newer change is waiting, still not quiet
    assert.strictEqual(delays().filter(function(ms) { return ms === QUIET_RETRY_MS; }).length, 1, 'one retry waits, not two');
    stop_watch();
    assert.deepEqual(delays(), [], 'stop leaves no timer behind');
  });
});
