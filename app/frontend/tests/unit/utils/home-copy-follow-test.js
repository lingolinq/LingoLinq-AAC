import * as QUnit from 'qunit';
import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import { follow_signup_copy, peek_signup_job, job_done_ok, stop_all_follows, timers, RETRACK_MS, SWAP_RETRY_MS,
  FAST_POLL_FOR_MS, SLOW_POLL_MS, FOLLOW_CAP_MS, LOOKUP_RETRIES, LOOKUP_RETRY_MS, PEEK_MS,
  mark_temporary_home, is_temporary_home, forget_temporary_home } from 'frontend/utils/home_copy_follow';
import LingoLinq from 'frontend/app';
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
    saved.set = timers.set; saved.clear = timers.clear; saved.now = timers.now; saved.session = LingoLinq.session;
    saved.signals = Object.assign({}, signals);
    clock = { next: 1, pending: {}, now: 1000000 };
    timers.now = function() { return clock.now; };
    timers.set = function(fn, ms) { var id = clock.next++; clock.pending[id] = { fn: fn, ms: ms }; return id; };
    timers.clear = function(id) { delete clock.pending[id]; };
    signals.pressing = function() { return false; };
    signals.dialog_open = function() { return false; };
    signals.scanning = function() { return false; };
    signals.tour_open = function() { return false; };
  });
  hooks.afterEach(function() {
    stop_all_follows();
    timers.set = saved.set; timers.clear = saved.clear; timers.now = saved.now; LingoLinq.session = saved.session;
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
    var calls = { tracked: [], untracked: [], copies: [], copy_opts: [], jumps: 0, landed: [], swapped: [], failed: [], ended: [], persisted: [], capped: 0 };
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
      copyAsHome: over.copyAsHome || function(b, u, l, o) { calls.copies.push([b.get('key'), o && typeof o.isCancelled]); calls.copy_opts.push(o); return Promise.resolve(copy); },
      onLanded: function(h) { calls.landed.push(h.get('key')); },
      onSwapped: function(h) { calls.swapped.push(h.get('key')); },
      onFailed: function(e) { calls.failed.push(e); },
      onEnded: function(o) { calls.ended.push(o); },
      onCapped: function() { calls.capped++; },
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
    assert.strictEqual(await f.promise, 'swapped', 'an errored job that ended: a fresh copy is made and switched to');
    assert.strictEqual(d.calls.copies.length, 1);
    assert.true(d.calls.copy_opts[0].fresh, 'not the half-made copy the errored job left (round 2, L2)');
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
  /* ROUND 2 (docs/task-management/2026-12-13_start-talking-at-once.md, "Round 2"). */
  test('a job that finished well: its copy is reused (not fresh), with a strict lookup', async function(assert) {
    var d = setup();
    var f = follow_signup_copy(d.opts);
    d.callbacks.progress({ status: 'finished', finished_at: 'x' });
    assert.strictEqual(await f.promise, 'swapped');
    assert.false(d.calls.copy_opts[0].fresh, 'reuse the finished copy');
    assert.true(d.calls.copy_opts[0].strict_lookup, 'a failed lookup never copies');
  });

  test('a job that never finishes: polls fast, then slowly, then stops at the cap and falls back once', async function(assert) {
    var d = setup();
    var f = follow_signup_copy(d.opts);
    d.callbacks.progress({ status: 'started' });
    assert.deepEqual(Object.keys(clock.pending), [], 'the first minutes: progress_tracker keeps polling, nothing else');
    assert.deepEqual(d.calls.untracked, []);
    clock.now += FAST_POLL_FOR_MS;
    d.callbacks.progress({ status: 'started' });
    assert.deepEqual(d.calls.untracked, ['track1'], 'after the first minutes the fast poll stops');
    assert.strictEqual(fire(SLOW_POLL_MS), 1, 'and it asks again SLOW_POLL_MS later');
    assert.strictEqual(d.calls.tracked.length, 2);
    d.callbacks.progress({ status: 'started' });
    assert.deepEqual(d.calls.untracked, ['track1', 'track2'], 'one answer per slow ask');
    assert.strictEqual(fire(SLOW_POLL_MS), 1);
    await flush();
    assert.deepEqual(d.calls.copies, [], 'no copy while under the cap');
    clock.now += FOLLOW_CAP_MS;
    d.callbacks.progress({ status: 'started' });
    assert.strictEqual(d.calls.capped, 1, 'the status is released (onCapped)');
    assert.strictEqual(await f.promise, 'swapped');
    assert.strictEqual(d.calls.copies.length, 1, 'falls back to copy_or_reuse_as_home once');
    assert.false(d.calls.copy_opts[0].fresh, 'the usual reuse-or-copy');
    assert.deepEqual(d.calls.untracked, ['track1', 'track2', 'track3'], 'polling stopped');
    assert.deepEqual(Object.keys(clock.pending), [], 'no timer left');
    assert.deepEqual(d.calls.ended, ['swapped'], 'and the status is told it ended');
  });

  test('the cap also ends a follow waiting to re-track after give-ups', async function(assert) {
    var d = setup();
    var f = follow_signup_copy(d.opts);
    d.callbacks.progress({ status: 'errored', sub_status: 'server_unresponsive' });
    clock.now += FOLLOW_CAP_MS;
    assert.strictEqual(fire(RETRACK_MS), 1);
    assert.strictEqual(d.calls.tracked.length, 1, 'no new poll past the cap');
    assert.strictEqual(d.calls.capped, 1);
    assert.strictEqual(await f.promise, 'swapped');
    assert.strictEqual(d.calls.copies.length, 1);
  });

  test('the server reports the job dead (errored, no finished_at): a fresh copy, not the half-made one', async function(assert) {
    var d = setup();
    var f = follow_signup_copy(d.opts);
    d.callbacks.progress({ id: '1_9', status: 'errored', result: { error: 'progress job is taking too long, possibly crashed' } });
    assert.strictEqual(await f.promise, 'swapped');
    assert.strictEqual(d.calls.copies.length, 1);
    assert.true(d.calls.copy_opts[0].fresh);
    assert.strictEqual(d.calls.tracked.length, 1, 'not tracked again');
  });

  test('a failed lookup at adopt time is asked again (bounded), never copied', async function(assert) {
    var tries = 0;
    var copy = EmberObject.create({ id: '1_60', key: 'aiden/vocal-flair-60' });
    var d = setup({ copyAsHome: function() { tries++; return tries < 3 ? Promise.reject({ lookup_failed: true }) : Promise.resolve(copy); } });
    var f = follow_signup_copy(d.opts);
    d.callbacks.progress({ finished_at: 'x' });
    await flush();
    assert.strictEqual(tries, 1);
    assert.deepEqual(d.calls.failed, [], 'not reported as failed');
    assert.strictEqual(fire(LOOKUP_RETRY_MS), 1, 'asked again later');
    await flush();
    assert.strictEqual(fire(LOOKUP_RETRY_MS), 1);
    assert.strictEqual(await f.promise, 'swapped', 'the copy is found on a later try');
    assert.strictEqual(tries, 3);
  });

  test('a lookup that keeps failing ends after LOOKUP_RETRIES, reported with lookup_failed', async function(assert) {
    var tries = 0;
    var d = setup({ copyAsHome: function() { tries++; return Promise.reject({ lookup_failed: true }); } });
    var f = follow_signup_copy(d.opts);
    d.callbacks.progress({ finished_at: 'x' });
    for (var i = 0; i < LOOKUP_RETRIES; i++) { await flush(); fire(LOOKUP_RETRY_MS); }
    assert.strictEqual(await f.promise, 'failed');
    assert.strictEqual(tries, LOOKUP_RETRIES + 1);
    assert.true(d.calls.failed[0].lookup_failed, 'the caller can tell it was the lookup');
    assert.deepEqual(Object.keys(clock.pending), []);
  });

  test('no status_url (the job already ended): adopts at once, no poll', async function(assert) {
    var d = setup();
    d.opts.status_url = null;
    var f = follow_signup_copy(d.opts);
    assert.strictEqual(await f.promise, 'swapped');
    assert.deepEqual(d.calls.tracked, []);
    assert.strictEqual(d.calls.copies.length, 1);
  });

  test('someone else signs in meanwhile: cancelled, nothing saved', async function(assert) {
    LingoLinq.session = { user_id: '1_7' }; // restored in afterEach
    var d = setup();
    var f = follow_signup_copy(d.opts);
    LingoLinq.session = { user_id: '1_8' };
    d.callbacks.progress({ finished_at: 'x' });
    assert.strictEqual(await f.promise, 'cancelled');
    assert.deepEqual(d.calls.copies, []);
  });

  test('peek_signup_job: the first answer, null after PEEK_MS, and stopped by the harness', async function(assert) {
    var cb = null; var untracked = [];
    var track = function(url, c) { cb = c; return 'p1'; };
    var untrack = function(id) { untracked.push(id); };
    var p = peek_signup_job('/api/v1/progress/1_9', { track: track, untrack: untrack });
    cb({ status: 'finished', finished_at: 'x' });
    assert.deepEqual(await p, { status: 'finished', finished_at: 'x' });
    assert.deepEqual(untracked, ['p1'], 'one answer, then the poll stops');
    assert.deepEqual(Object.keys(clock.pending), [], 'its timer is cleared');
    var q = peek_signup_job('/api/v1/progress/1_9', { track: track, untrack: untrack });
    assert.strictEqual(fire(PEEK_MS), 1);
    assert.strictEqual(await q, null, 'no answer in time');
    var r = peek_signup_job('/api/v1/progress/1_9', { track: track, untrack: untrack });
    stopHomeCopyFollows();
    assert.deepEqual(await r, { stopped: true });
    assert.deepEqual(Object.keys(clock.pending), []);
    assert.true(job_done_ok({ status: 'finished', finished_at: 'x' }));
    assert.false(job_done_ok({ status: 'errored', finished_at: 'x' }), 'an errored end is not a finished copy');
    assert.false(job_done_ok({ status: 'started' }));
  });
  /* ROUND 3 (docs/task-management/2026-12-13_start-talking-at-once.md, "Round 3"). */
  function stash(data) {
    return { data: data, get: function(k) { return this.data[k]; }, persist: function(k, v) { this.data[k] = v; } };
  }
  function person(id, home) {
    return EmberObject.create({ id: id, _actual_id: '1_7', global_id: id === 'self' ? '1_7' : id, user_name: 'aiden', preferences: { home_board: home || { id: SPOT.id, key: SPOT.key } } });
  }

  test('F1: adopting the copy clears the temporary mark; a mark for another board is kept', async function(assert) {
    var d = setup();
    d.opts.stashes = stash({ temporary_home: { user_id: '1_7', id: SPOT.id, key: SPOT.key }, root_board_state: { id: SPOT.id, key: SPOT.key } });
    var f = follow_signup_copy(d.opts);
    d.callbacks.progress({ finished_at: 'x' });
    assert.strictEqual(await f.promise, 'swapped');
    assert.strictEqual(d.opts.stashes.data.temporary_home, null, 'the home board is their copy now: nothing temporary');
    assert.deepEqual(d.opts.stashes.data.root_board_state, { id: '1_60', key: 'aiden/vocal-flair-60' });
    var e = setup();
    var newer = { user_id: '1_7', id: '1_5', key: 'example/other' };
    e.opts.stashes = stash({ temporary_home: newer, root_board_state: null });
    var g = follow_signup_copy(e.opts);
    e.callbacks.progress({ finished_at: 'x' });
    await g.promise;
    assert.deepEqual(e.opts.stashes.data.temporary_home, newer, "a newer temporary choice keeps its own mark");
  });

  test('F1: the mark names the person and the board; a deliberate choice forgets it and the session marker', function(assert) {
    var s = stash({});
    var me = person('1_7');
    mark_temporary_home(s, me, SPOT);
    assert.deepEqual(s.data.temporary_home, { user_id: '1_7', id: SPOT.id, key: SPOT.key }, 'by backend id');
    assert.true(is_temporary_home(s, me, { id: SPOT.id, key: SPOT.key }));
    assert.true(is_temporary_home(s, person('self'), { id: SPOT.id, key: SPOT.key }), "the 'self' record is the same person");
    assert.false(is_temporary_home(s, person('1_8'), { id: SPOT.id, key: SPOT.key }), 'someone else');
    assert.false(is_temporary_home(s, me, { id: '1_5', key: 'aiden/my-board' }), 'another board');
    var state = { home_copy_pending: { id: SPOT.id, key: SPOT.key } };
    forget_temporary_home({ get: function(k) { return state[k]; }, set: function(k, v) { state[k] = v; } }, s);
    assert.strictEqual(s.data.temporary_home, null, 'the mark is gone');
    assert.strictEqual(state.home_copy_pending, null, 'and a running follow is superseded');
    var none = stash({});
    mark_temporary_home(none, EmberObject.create({ id: 'self' }), SPOT);
    assert.strictEqual(none.data.temporary_home, undefined, 'no backend id: no mark');
  });

  test("F2: the follow reads and saves the live record of the same person, not the 'self' record it started with", async function(assert) {
    var users = [];
    var copy = EmberObject.create({ id: '1_60', key: 'aiden/vocal-flair-60' });
    var d = setup({ copyAsHome: function(b, u) { users.push(u); return Promise.resolve(copy); } });
    var self_record = person('self');
    var live = person('1_7');
    d.opts.user = self_record;
    d.state.sessionUser = self_record;
    d.state.currentUser = live;
    var f = follow_signup_copy(d.opts);
    d.callbacks.progress({ finished_at: 'x' });
    assert.strictEqual(await f.promise, 'swapped');
    assert.strictEqual(users[0], live, 'the copy is saved as home on the live record');
    var e = setup();
    e.opts.user = person('self');
    e.state.sessionUser = e.opts.user;
    e.state.currentUser = person('1_7');
    var g = follow_signup_copy(e.opts);
    var outcome = null;
    g.promise.then(function(o) { outcome = o; });
    e.state.currentUser.set('preferences', { home_board: { id: '1_5', key: 'aiden/my-board', level: 3 } }); // saved from Preferences
    e.callbacks.progress({ status: 'started' });
    await flush();
    assert.strictEqual(outcome, 'cancelled', 'the live record says the home board moved, though the self record does not');
    assert.deepEqual(e.calls.copies, []);
  });

  test('F7: in a speak-as session the Speak Mode home is not changed and nothing switches; as themself it does', async function(assert) {
    var d = setup({ state: { speakModeUser: person('1_8') } });
    d.opts.user = person('1_7');
    var f = follow_signup_copy(d.opts);
    d.callbacks.progress({ finished_at: 'x' });
    assert.strictEqual(await f.promise, 'landed', 'the copy is their home board, but not switched on screen');
    assert.strictEqual(d.calls.jumps, 0, 'no jump');
    assert.deepEqual(d.calls.persisted, [], "the other person's Speak Mode home is untouched");
    assert.strictEqual(d.state.home_copy_pending, null, 'the marker is still cleared');
    var e = setup({ state: { speakModeUser: person('1_7') } });
    e.opts.user = person('self');
    var g = follow_signup_copy(e.opts);
    e.callbacks.progress({ finished_at: 'x' });
    assert.strictEqual(await g.promise, 'swapped', 'speaking as themself');
    assert.strictEqual(e.calls.jumps, 1);
  });
});
