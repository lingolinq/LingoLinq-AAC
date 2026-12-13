import RSVP from 'rsvp';
import { owner_gone } from './live_service';
import { is_set_entry } from './board_set_entry';
import modal from './modal';
import scanner from './scanner';
import buttonTracker from './raw_events';

/* STAGE E: BOARDS STAY CURRENT ACROSS DEVICES (docs/task-management/2026-12-12_board-freshness-root-first.md).
   The board cache (utils/board_detail_cache.js) opens a cached board at once and asks the server in the background which
   boards of the user's home, sidebar and starred sets changed (_check_revisions); a changed board is dropped so the NEXT
   open fetches it. Without this module the board already on screen kept the old version until it was opened again.

   1. check_before_serving: when the person arrives at the board pages from elsewhere (never on a folder hop: the
      2026-11-29 rule), before a cached copy is served, if the last revisions answer is older than the gap and the copy
      older than that answer, wait for a new answer, at most CHECK_ON_OPEN_MS. A changed board is dropped by that answer, so the page fetches the
      new version instead of showing the old one first. No answer in time (slow network, offline): the cached copy shows
      and step 3 corrects it.
   2. watch: while a board page is open and visible, ask every TICK_MS; the cache sends a request only once per gap
      (2 minutes, 4 on Data Saver or 2G), so the board is checked about every gap.
   3. When an answer says the board on screen changed, the page fetches it at the next quiet moment (is_quiet) and puts
      it on screen if the moment is still quiet when the answer arrives: not in edit mode, nothing in the sentence bar,
      no finger down, no dialog open, no scanning, and no button tapped for QUIET_MS (Traci, 2026-12-12: "only between
      taps, never while someone is building a sentence"). Fetching at the quiet moment, not at detection, means a
      held copy can never be older than a save the person made meanwhile (review finding F1). Dwell and switch-scanning
      users get no in-place update at all (Traci, 2026-12-12, F3): a changed board shows the next time they open it or
      hop to it, since the answer already dropped the old copy.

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

// The things outside the app state that make a moment not quiet, read through one object so a test can set them.
export var signals = {
  pressing: function() { return !!buttonTracker.buttonDown; }, // a finger or pointer is down on a button
  dialog_open: function() { return !!(modal.is_open() || modal.board_preview_open()); },
  scanning: function() { return !!scanner.actively_scanning(); }
};

// opts (both optional): key, the board about to be served, and transition, the route transition. Only waits when the
// person arrives at the board pages from elsewhere (a folder hop never waits: board_set_entry is_set_entry), a cached
// copy would be served, the last answer is older than the gap, and the copy is older than that answer (a copy fetched
// after it is at least as current as that answer; a change made since is left to the watcher). Then it returns a promise that resolves (never rejects) once a
// fresh revisions answer arrived or CHECK_ON_OPEN_MS passed; every page waiting on the same check shares one deadline.
// Otherwise it starts the usual background check and returns null, so the caller serves synchronously, exactly as before
// stage E (a navigation replaced at once must still start its own request: tests/unit/routes/board-detail-device-copy-test.js).
var _open_wait = null;
export function check_before_serving(cache, user, has_cached_copy, opts) {
  opts = opts || {};
  var answer_age = cache.revisions_answer_age();
  var stale_answer = answer_age >= cache.revisions_gap();
  var copy_newer = !!opts.key && typeof cache.copy_age === 'function' && cache.copy_age(opts.key) < answer_age;
  var check = cache.check_revisions(user);
  if (!has_cached_copy || !stale_answer || copy_newer || !is_set_entry(opts.transition)) { return null; }
  if (_open_wait && _open_wait.check === check) { return _open_wait.promise; }
  var wait = { check: check };
  wait.promise = new RSVP.Promise(function(resolve) {
    var timer = timers.set(function() { done(); }, CHECK_ON_OPEN_MS);
    var done = function() {
      timers.clear(timer);
      if (_open_wait === wait) { _open_wait = null; }
      resolve();
    };
    RSVP.resolve(check).then(done, done);
  });
  _open_wait = wait;
  return wait.promise;
}

// Whether this person may have the board on screen replaced at all. Dwell and switch scanning select by holding still or
// by a timed sweep, so no moment is safely "between taps"; they get the new version on the next open or hop (F3).
export function in_place_allowed(appState) {
  if (!appState || typeof appState.get !== 'function') { return false; }
  return !appState.get('currentUser.preferences.device.dwell') && !appState.get('currentUser.preferences.device.scanning');
}

// Whether now is a moment the board on screen may be replaced without disturbing the person using it.
export function is_quiet(appState, now) {
  if (!appState || typeof appState.get !== 'function') { return false; }
  if (appState.get('edit_mode')) { return false; }
  var list = appState.get('button_list');
  if (list && list.length > 0) { return false; }
  if (signals.pressing() || signals.dialog_open() || signals.scanning()) { return false; }
  var last = appState.get('last_activation') || 0;
  return (now || Date.now()) - last >= QUIET_MS;
}

var _watchers = [];

// opts: { owner, cache, user: fn -> user, current: fn -> {id, key, actual_id} of the board on screen,
// refresh: fn(when_quiet), busy: optional fn -> true while the page itself is not quiet (Modern's editor keeps its own
// edit_mode; Modern's sentence bar is its own sentence_parts) }. refresh is called at a quiet moment, fetches the changed
// board and calls when_quiet(apply) with the step that puts it on screen. Returns stop().
export function watch(opts) {
  var watcher = { stopped: false, tick: null, retry: null, off: null, pending: null };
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
  // A board loaded by its address keeps the address as its id and the numeric id in _actual_id
  // (serializers/application.js); the change list names the numeric id or the key, so all three are compared (F6).
  var on_screen = function(ids) {
    var current = opts.current() || {};
    return ids.some(function(id) { return !!id && (id === current.id || id === current.key || id === current.actual_id); });
  };
  var same_board = function(a, b) { return a.key === b.key && a.id === b.id; };
  var quiet_now = function() { return in_place_allowed(opts.owner) && is_quiet(opts.owner) && !(opts.busy && opts.busy()); };
  var retry_later = function() {
    if (watcher.retry) { timers.clear(watcher.retry); }
    watcher.retry = timers.set(function() { watcher.retry = null; attempt(); }, QUIET_RETRY_MS);
  };
  // watcher.pending: the board that was on screen when the change was detected; the update is dropped once the page
  // shows another board. At a quiet moment refresh(when_quiet) fetches the new version; when_quiet(apply) puts it on
  // screen only if the moment is still quiet and the same board is still shown, else the whole step runs again at the
  // next quiet moment (a fresh fetch, so what is drawn is never older than what the person just did).
  function attempt() {
    if (watcher.retry) { timers.clear(watcher.retry); watcher.retry = null; } // a direct call replaces a scheduled retry, so no handle is lost (review N6)
    var target = watcher.pending;
    if (!alive() || !target) { return; }
    if (!same_board(opts.current() || {}, target) || !in_place_allowed(opts.owner)) { watcher.pending = null; return; }
    if (!quiet_now()) { retry_later(); return; }
    opts.refresh(function(apply) {
      if (!alive()) { return; }
      if (watcher.pending !== target) { if (watcher.pending) { attempt(); } return; } // a newer change came in during the fetch: fetch again
      if (!same_board(opts.current() || {}, target)) { watcher.pending = null; return; }
      if (!quiet_now()) { retry_later(); return; }
      watcher.pending = null;
      apply();
    });
  }
  watcher.off = cache.on_changed(function(ids) {
    if (!alive() || !on_screen(ids) || !in_place_allowed(opts.owner)) { return; }
    watcher.pending = opts.current() || {};
    if (watcher.retry) { timers.clear(watcher.retry); watcher.retry = null; }
    attempt();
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
