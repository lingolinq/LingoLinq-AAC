import * as QUnit from 'qunit';
import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import { follow_signup_copy, stop_all_follows, timers, RETRACK_MS, SWAP_RETRY_MS } from 'frontend/utils/home_copy_follow';
import { signals, quiet_now, can_switch_in_place, QUIET_MS } from 'frontend/utils/quiet_moment';
import { stopHomeCopyFollows } from 'frontend/tests/helpers/jasmine';

/* "START TALKING NOW" FOLLOWS THE SIGN-UP COPY (P11, docs/task-management/2026-12-13_start-talking-at-once.md).
   The person speaks on the library starter board at once; the sign-up copy job is followed to its END (finished_at)
   with no second copy meanwhile; the copy is then made the home board and the board on screen switches to it only at
   a quiet moment, never for dwell or switch-scanning users. Timers, the progress poll and the quiet signals are all
   injected: nothing here depends on the clock. */
module('Unit | Utility | home_copy_follow', function(hooks) {
  var saved = {};
  var clock;
  hooks.beforeEach(function() {
    saved.set = timers.set; saved.clear = timers.clear;
    saved.signals = Object.assign({}, signals);
    clock = { next: 1, pending: {} };
    timers.set = function(fn, ms) { var id = clock.next++; clock.pending[id] = { fn: fn, ms: ms }; return id; };
    timers.clear = function(id) { delete clock.pending[id]; };
    signals.pressing = function() { return false; };
    signals.dialog_open = function() { return false; };
    signals.scanning = function() { return false; };
    signals.tour_open = function() { return false; };
  });
  hooks.afterEach(function() {
    stop_all_follows();
    timers.set = saved.set; timers.clear = saved.clear;
    Object.assign(signals, saved.signals);
  });
  var fire = function(ms) {
    var ids = Object.keys(clock.pending).filter(function(id) { return clock.pending[id].ms === ms; });
    ids.forEach(function(id) { var t = clock.pending[id]; delete clock.pending[id]; t.fn(); });
    return ids.length;
  };
  var flush = function() { return new Promise(function(r) { setTimeout(r, 0); }); };

  var SPOT = { id: '1_100', key: 'lingolinq/vocal-flair-60' };
  function setup(over) {
    over = over || {};
    var calls = { tracked: [], untracked: [], copies: [], jumps: 0, landed: [], swapped: [], failed: [], ended: [], persisted: [] };
    var state = Object.assign({
      home_copy_pending: { id: SPOT.id, key: SPOT.key }, speak_mode: true, 'currentBoardState.key': SPOT.key,
      edit_mode: false, button_list: [], last_activation: Date.now() - (QUIET_MS + 500),
      'currentUser.preferences.device.dwell': false, 'currentUser.preferences.device.scanning': false
    }, over.state || {});
    var root = { id: SPOT.id, key: SPOT.key };
    var appState = {
      get: function(k) { return state[k]; },
      set: function(k, v) { state[k] = v; },
      jump_to_root_board: function() { calls.jumps++; },
      stashes: { get: function(k) { return k === 'root_board_state' ? root : null; }, persist: function(k, v) { calls.persisted.push([k, v]); root = v; } }
    };
    var user = EmberObject.create({ user_name: 'aiden', preferences: { home_board: { id: SPOT.id, key: SPOT.key } } });
    var copy = EmberObject.create({ id: '1_60', key: 'aiden/vocal-flair-60' });
    var callbacks = {};
    var opts = {
      appState: appState, user: user, board: EmberObject.create(SPOT), spot: SPOT, locale: 'en', status_url: '/api/v1/progress/1_9',
      track: function(url, cb) { calls.tracked.push(url); callbacks.progress = cb; return 'track' + calls.tracked.length; },
      untrack: function(id) { calls.untracked.push(id); },
      copyAsHome: over.copyAsHome || function(b, u, l, o) { calls.copies.push([b.get('key'), o && typeof o.isCancelled]); return Promise.resolve(copy); },
      onLanded: function(h) { calls.landed.push(h.get('key')); },
      onSwapped: function(h) { calls.swapped.push(h.get('key')); },
      onFailed: function(e) { calls.failed.push(e); },
      onEnded: function(o) { calls.ended.push(o); },
      busy: over.busy
    };
    return { calls: calls, state: state, opts: opts, callbacks: callbacks, user: user };
  }

  test('no copy while the sign-up job runs; its end (finished_at) adopts the copy', async function(assert) {
    var d = setup();
    var f = follow_signup_copy(d.opts);
    assert.deepEqual(d.calls.tracked, ['/api/v1/progress/1_9'], 'follows the sign-up job');
    d.callbacks.progress({ status: 'started' });
    d.callbacks.progress({ status: 'pending' });
    await flush();
    assert.deepEqual(d.calls.copies, [], 'nothing copied while the job runs, and no time limit');
    d.callbacks.progress({ status: 'finished', finished_at: '2026-12-13T10:00:00Z' });
    assert.strictEqual(await f.promise, 'swapped');
    assert.deepEqual(d.calls.copies, [['lingolinq/vocal-flair-60', 'function']], 'then the usual reuse, once, cancellable');
    assert.deepEqual(d.calls.untracked, ['track1'], 'the poll is stopped');
    assert.strictEqual(d.state.home_copy_pending, null, 'the marker is cleared');
    assert.deepEqual(d.calls.persisted, [['root_board_state', { id: '1_60', key: 'aiden/vocal-flair-60' }]], 'Home now goes to the copy');
  });

  test('a give-up by the progress poll is not the job ending: no copy, and it follows again later', async function(assert) {
    var d = setup();
    var f = follow_signup_copy(d.opts);
    d.callbacks.progress({ status: 'errored', sub_status: 'server_unresponsive' });
    await flush();
    assert.deepEqual(d.calls.copies, [], 'no second copy on a give-up');
    assert.strictEqual(fire(RETRACK_MS), 1, 'tracks again after RETRACK_MS');
    assert.strictEqual(d.calls.tracked.length, 2);
    d.callbacks.progress({ status: 'errored', finished_at: '2026-12-13T10:00:00Z' });
    assert.strictEqual(await f.promise, 'swapped', 'an errored job that ended: the reuse (or copy) runs');
    assert.strictEqual(d.calls.copies.length, 1);
  });

  test('at a quiet moment with the library board on screen in Speak Mode: switches once, with the note', async function(assert) {
    var d = setup();
    var f = follow_signup_copy(d.opts);
    d.callbacks.progress({ finished_at: 'x' });
    assert.strictEqual(await f.promise, 'swapped');
    assert.strictEqual(d.calls.jumps, 1, 'jump_to_root_board, now the copy');
    assert.deepEqual(d.calls.swapped, ['aiden/vocal-flair-60']);
    assert.deepEqual(d.calls.landed, ['aiden/vocal-flair-60']);
  });

  test('never mid-sentence or mid-tap: waits for the quiet moment', async function(assert) {
    var d = setup({ state: { button_list: [{ label: 'I' }] } });
    var f = follow_signup_copy(d.opts);
    d.callbacks.progress({ finished_at: 'x' });
    await flush(); await flush();
    assert.strictEqual(d.calls.jumps, 0, 'a word in the sentence bar: no switch');
    assert.deepEqual(d.calls.landed, ['aiden/vocal-flair-60'], 'the home board is already theirs');
    d.state.button_list = [];
    d.state.last_activation = Date.now();
    fire(SWAP_RETRY_MS);
    assert.strictEqual(d.calls.jumps, 0, 'a tap under 1.5 s ago: no switch');
    d.state.last_activation = Date.now() - (QUIET_MS + 10);
    signals.pressing = function() { return true; };
    fire(SWAP_RETRY_MS);
    assert.strictEqual(d.calls.jumps, 0, 'a finger down: no switch');
    signals.pressing = function() { return false; };
    signals.dialog_open = function() { return true; };
    fire(SWAP_RETRY_MS);
    assert.strictEqual(d.calls.jumps, 0, 'a dialog open: no switch');
    signals.dialog_open = function() { return false; };
    d.state.edit_mode = true;
    fire(SWAP_RETRY_MS);
    assert.strictEqual(d.calls.jumps, 0, 'edit mode: no switch');
    d.state.edit_mode = false;
    fire(SWAP_RETRY_MS);
    assert.strictEqual(await f.promise, 'swapped');
    assert.strictEqual(d.calls.jumps, 1, 'switched at the first quiet moment');
  });

  test("Modern's own sentence keeps it waiting (busy)", async function(assert) {
    var busy = true;
    var d = setup({ busy: function() { return busy; } });
    var f = follow_signup_copy(d.opts);
    d.callbacks.progress({ finished_at: 'x' });
    await flush(); await flush();
    assert.strictEqual(d.calls.jumps, 0);
    busy = false;
    fire(SWAP_RETRY_MS);
    assert.strictEqual(await f.promise, 'swapped');
  });

  test('dwell and switch-scanning users: never switched in place (their next open shows the copy)', async function(assert) {
    var dwell = setup({ state: { 'currentUser.preferences.device.dwell': true } });
    var f1 = follow_signup_copy(dwell.opts);
    dwell.callbacks.progress({ finished_at: 'x' });
    assert.strictEqual(await f1.promise, 'landed');
    assert.strictEqual(dwell.calls.jumps, 0, 'dwell');
    assert.deepEqual(dwell.calls.persisted.length, 1, 'Home goes to the copy');
    var scan = setup({ state: { 'currentUser.preferences.device.scanning': true } });
    var f2 = follow_signup_copy(scan.opts);
    scan.callbacks.progress({ finished_at: 'x' });
    assert.strictEqual(await f2.promise, 'landed');
    assert.strictEqual(scan.calls.jumps, 0, 'scanning');
    assert.deepEqual(Object.keys(clock.pending), [], 'no retry left waiting');
  });

  test('not on the library board, or not in Speak Mode: no switch, nothing left running', async function(assert) {
    var folder = setup({ state: { 'currentBoardState.key': 'lingolinq/vocal-flair-60-people' } });
    var f1 = follow_signup_copy(folder.opts);
    folder.callbacks.progress({ finished_at: 'x' });
    assert.strictEqual(await f1.promise, 'landed');
    var away = setup({ state: { speak_mode: false } });
    var f2 = follow_signup_copy(away.opts);
    away.callbacks.progress({ finished_at: 'x' });
    assert.strictEqual(await f2.promise, 'landed');
    assert.strictEqual(folder.calls.jumps + away.calls.jumps, 0);
  });

  test('a newer choice wins: superseded marker, or a home board picked elsewhere, saves nothing', async function(assert) {
    var d = setup();
    var f = follow_signup_copy(d.opts);
    d.state.home_copy_pending = { id: '1_5', key: 'aiden/other' };
    d.callbacks.progress({ finished_at: 'x' });
    assert.strictEqual(await f.promise, 'cancelled');
    var e = setup();
    var g = follow_signup_copy(e.opts);
    e.user.set('preferences', { home_board: { id: '1_5', key: 'aiden/my-board' } });
    e.callbacks.progress({ status: 'started' });
    assert.strictEqual(await g.promise, 'cancelled');
    assert.deepEqual(d.calls.copies.concat(e.calls.copies), [], 'no copy reused or made');
    assert.deepEqual(d.calls.persisted.concat(e.calls.persisted), []);
  });

  test('a copy that cannot be made: the marker is cleared and the failure reported', async function(assert) {
    var d = setup({ copyAsHome: function() { return Promise.reject('nope'); } });
    var f = follow_signup_copy(d.opts);
    d.callbacks.progress({ finished_at: 'x' });
    assert.strictEqual(await f.promise, 'failed');
    assert.deepEqual(d.calls.failed, ['nope']);
    assert.strictEqual(d.state.home_copy_pending, null);
    assert.deepEqual(d.calls.ended, ['failed'], 'the status is told it ended');
  });

  test('stop() ends the poll and every timer; the harness stops every follow before each test', async function(assert) {
    var d = setup();
    var f = follow_signup_copy(d.opts);
    d.callbacks.progress({ status: 'errored', sub_status: 'server_unresponsive' });
    assert.strictEqual(Object.keys(clock.pending).length, 1, 'a re-track waiting');
    var e = setup();
    var g = follow_signup_copy(e.opts);
    assert.true((QUnit.config.globalHooks.beforeEach || []).includes(stopHomeCopyFollows), 'registered as a global beforeEach hook');
    stopHomeCopyFollows();
    assert.strictEqual(await f.promise, 'stopped');
    assert.strictEqual(await g.promise, 'stopped');
    assert.deepEqual(Object.keys(clock.pending), [], 'no timer left');
    assert.deepEqual(e.calls.untracked, ['track1'], 'the running poll is stopped');
    e.callbacks.progress({ finished_at: 'x' });
    await flush();
    assert.deepEqual(e.calls.copies, [], 'a late answer does nothing');
  });

  test('quiet_now and can_switch_in_place read the documented signals', function(assert) {
    var state = { edit_mode: false, button_list: [], last_activation: 1000 };
    var app = { get: function(k) { return state[k]; } };
    assert.true(quiet_now(app, null, 1000 + QUIET_MS), 'quiet after QUIET_MS');
    assert.false(quiet_now(app, null, 1000 + QUIET_MS - 1), 'not before');
    signals.tour_open = function() { return true; };
    assert.false(quiet_now(app, null, 1000 + QUIET_MS), 'a tour step showing');
    signals.tour_open = function() { return false; };
    signals.scanning = function() { return true; };
    assert.false(quiet_now(app, null, 1000 + QUIET_MS), 'scanning');
    signals.scanning = function() { return false; };
    assert.false(quiet_now(app, function() { return true; }, 1000 + QUIET_MS), 'the page is busy');
    var prefs = { 'currentUser.preferences.device.dwell': false, 'currentUser.preferences.device.scanning': false };
    var who = { get: function(k) { return prefs[k]; } };
    assert.true(can_switch_in_place(who));
    prefs['currentUser.preferences.device.dwell'] = true;
    assert.false(can_switch_in_place(who), 'dwell');
    prefs['currentUser.preferences.device.dwell'] = false;
    prefs['currentUser.preferences.device.scanning'] = true;
    assert.false(can_switch_in_place(who), 'scanning');
  });
});
