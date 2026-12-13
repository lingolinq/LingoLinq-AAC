import RSVP from 'rsvp';
import { owner_gone } from './live_service';

/* STAGE E: BOARDS STAY CURRENT ACROSS DEVICES (docs/task-management/2026-12-12_board-freshness-root-first.md).
   The board cache (utils/board_detail_cache.js) opens a cached board at once and asks the server in the background which
   boards of the user's home, sidebar and starred sets changed (_check_revisions); a changed board is dropped so the NEXT
   open fetches it. Without this module the board already on screen kept the old version until it was opened again.

   1. check_before_serving: before a board page serves a cached copy, if the last revisions answer is older than the gap,
      wait for a new answer, at most CHECK_ON_OPEN_MS. A changed board is dropped by that answer, so the page fetches the
      new version instead of showing the old one first. No answer in time (slow network, offline): the cached copy shows
      and step 3 corrects it.
   2. watch: while a board page is open and visible, ask every TICK_MS; the cache sends a request only once per gap
      (2 minutes, 4 on Data Saver or 2G), so the board is checked about every gap.
   3. When an answer says the board on screen changed, the page fetches it and applies it at the next quiet moment
      (is_quiet): not in edit mode, nothing in the sentence bar, and no button tapped for QUIET_MS (Traci, 2026-12-12:
      "only between taps, never while someone is building a sentence").

   Every timer keeps its handle; every scheduled step captures the owner (the appState when it was scheduled) and stops
   once that owner is torn down (owner_gone, .claude/rules/testing-frontend.md "Deferred work"). The test harness stops
   every watcher before each test (stopBoardFreshnessWatchers in tests/helpers/jasmine.js). */

export var CHECK_ON_OPEN_MS = 1000;
export var QUIET_MS = 1500;
export var QUIET_RETRY_MS = 1000;
// The watcher asks this often; the cache throttles real requests to one per gap, so a check lands within gap + TICK_MS
// of the last answer even when a board open asked in between (a tick timed to the gap could fall just inside the
// throttle and push the next check to twice the gap).
export var TICK_MS = 15 * 1000;

// The timer functions this module uses, so a test can run its clock by hand (tests/unit/utils/board-freshness-test.js)
// without replacing the browser's timers under Ember.
export var timers = {
  set: function(fn, ms) { return setTimeout(fn, ms); },
  clear: function(handle) { clearTimeout(handle); }
};

// Only waits when a cached copy would be served and the last answer is older than the gap: then it returns a promise
// that resolves (never rejects) once a fresh revisions answer arrived or CHECK_ON_OPEN_MS passed. Otherwise it starts
// the usual background check and returns null, so the caller serves synchronously, exactly as before stage E (a
// navigation replaced at once must still start its own request: tests/unit/routes/board-detail-device-copy-test.js).
export function check_before_serving(cache, user, has_cached_copy) {
  var stale_answer = cache.revisions_answer_age() >= cache.revisions_gap();
  var check = cache.check_revisions(user);
  if (!has_cached_copy || !stale_answer) { return null; }
  return new RSVP.Promise(function(resolve) {
    var timer = timers.set(resolve, CHECK_ON_OPEN_MS);
    var done = function() { timers.clear(timer); resolve(); };
    RSVP.resolve(check).then(done, done);
  });
}

// Whether now is a moment the board on screen may be replaced without disturbing the person using it.
export function is_quiet(appState, now) {
  if (!appState || typeof appState.get !== 'function') { return false; }
  if (appState.get('edit_mode')) { return false; }
  var list = appState.get('button_list');
  if (list && list.length > 0) { return false; }
  var last = appState.get('last_activation') || 0;
  return (now || Date.now()) - last >= QUIET_MS;
}

var _watchers = [];

// opts: { owner, cache, user: fn -> user, current: fn -> {id, key} of the board on screen, refresh: fn(when_quiet),
// busy: optional fn -> true while the page itself is not quiet (Modern's editor keeps its own edit_mode) }.
// refresh fetches the changed board and calls when_quiet(apply) with the step that puts it on screen. Returns stop().
export function watch(opts) {
  var watcher = { stopped: false, tick: null, retry: null, off: null };
  var cache = opts.cache;
  var alive = function() { return !watcher.stopped && !owner_gone(opts.owner); };
  var visible = function() { return typeof document === 'undefined' || document.visibilityState !== 'hidden'; };
  var schedule_tick = function() {
    watcher.tick = timers.set(function() {
      watcher.tick = null;
      if (!alive()) { return; }
      if (visible()) { cache.check_revisions(opts.user()); }
      schedule_tick();
    }, TICK_MS);
  };
  var on_screen = function(ids) {
    var current = opts.current() || {};
    return ids.some(function(id) { return !!id && (id === current.id || id === current.key); });
  };
  // shown_for: the board that was on screen when the change was detected; an update for it is dropped once the page
  // shows another board, however long the fetch took.
  var quiet_step = function(shown_for) { return function(apply) {
    var attempt = function() {
      watcher.retry = null;
      if (!alive()) { return; }
      var now_on = opts.current() || {};
      if (now_on.key !== shown_for.key || now_on.id !== shown_for.id) { return; } // the page moved on: nothing to update
      if (is_quiet(opts.owner) && !(opts.busy && opts.busy())) { apply(); return; }
      watcher.retry = timers.set(attempt, QUIET_RETRY_MS);
    };
    if (watcher.retry) { timers.clear(watcher.retry); }
    attempt();
  }; };
  watcher.off = cache.on_changed(function(ids) {
    if (!alive() || !on_screen(ids)) { return; }
    opts.refresh(quiet_step(opts.current() || {}));
  });
  watcher.stop = function() {
    watcher.stopped = true;
    if (watcher.tick) { timers.clear(watcher.tick); watcher.tick = null; }
    if (watcher.retry) { timers.clear(watcher.retry); watcher.retry = null; }
    if (watcher.off) { watcher.off(); watcher.off = null; }
    _watchers = _watchers.filter(function(w) { return w !== watcher; });
  };
  _watchers.push(watcher);
  schedule_tick();
  return watcher.stop;
}

// For the test harness: stops every watcher (their timers and listeners), as the other wall-clock pollers are stopped.
export function stop_all_watchers() {
  _watchers.slice().forEach(function(w) { w.stop(); });
}
