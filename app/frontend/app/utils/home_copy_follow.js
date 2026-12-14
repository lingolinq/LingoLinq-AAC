import RSVP from 'rsvp';
import progress_tracker from './progress_tracker';
import { owner_gone } from './live_service';
import { copy_or_reuse_as_home, discard_cancelled_copy } from './board-copy';
import { can_switch_in_place, quiet_now } from './quiet_moment';

/* A HOME BOARD THAT IS THE LIBRARY BOARD UNTIL THE PERSON'S OWN COPY LANDS.

   The trial bar's "Use this board" for yourself (components/trial-bar.js#_performUse) and "Start talking now"
   (utils/tours/start_talking.js) both save a library board as the home board right away, mark it in
   `appState.home_copy_pending` ({id, key}), and let the person's own copy replace it when it is made. The two
   helpers below are that marker's rules, shared by both:
   - home_copy_superseded: a newer choice wins. The marker names another board (another "Use this board"), or nothing.
   - adopt_landed_copy: when the copy lands, clear the marker (unless superseded) and point this Speak Mode session's
     home (`root_board_state`, which Speak Mode entry set to the library board) at the copy.

   follow_signup_copy is "Start talking now"'s background step (P11, docs/task-management/2026-12-13_start-talking-at-once.md):
   1. Follow the sign-up copy job (lib/user_board_provisioner.rb, listed in `pending_signup_copies`) to its END: a
      progress answer with `finished_at` (an errored job sets it too, lib/signup_copies.rb). No time limit, and no
      copy is made while the job runs, so there is only ever one copy. The job's root board exists seconds into the
      job, but its folder links are rewritten until the job ends (app/services/board_set_copier.rb), so it is not
      adopted earlier. When progress_tracker gives up (no answer after its retries: offline, server down), that is not
      the job's end: it tracks again after RETRACK_MS.
   2. Then the usual copy_or_reuse_as_home (utils/board-copy.js), which finds the job's copy and saves it as the home
      board; it copies only when the ended job left no copy.
   3. If the library board is still on screen in Speak Mode, switch to the copy at a quiet moment
      (utils/quiet_moment.js), trying again every SWAP_RETRY_MS; never for dwell or switch-scanning users, who get it
      on their next open (Home and the home board already name the copy). Leaving that board, or Speak Mode, ends it.
   Cancelled (nothing is saved) once the marker is superseded, the home board is no longer the library board (picked
   elsewhere meanwhile), or the app that started it is torn down. Every timer keeps its handle; stop() ends it all,
   and the test harness stops every follow before each test (stop_all_follows, tests/helpers/jasmine.js). */

export var RETRACK_MS = 30 * 1000;
export var SWAP_RETRY_MS = 1000;

// The timer functions this module uses, so a test can run its clock by hand.
export var timers = {
  set: function(fn, ms) { return window.setTimeout(fn, ms); },
  clear: function(handle) { window.clearTimeout(handle); }
};

export function home_copy_superseded(appState, spot) {
  var pending = appState.get('home_copy_pending');
  return !pending || pending.key !== spot.key;
}

export function adopt_landed_copy(appState, stashes, spot, home) {
  if (!home_copy_superseded(appState, spot)) { appState.set('home_copy_pending', null); }
  var root = stashes && stashes.get('root_board_state');
  if (home && root && root.key === spot.key) { stashes.persist('root_board_state', { id: home.get('id'), key: home.get('key') }); }
}

var _follows = [];

/* opts: { appState, user, board (the library board record), spot ({id, key} of it), locale, status_url,
   busy (optional fn, utils/quiet_moment.js page_busy), onLanded(home), onSwapped(home), onFailed(err), onEnded(),
   and for tests: copyAsHome, discardCopy, track, untrack }.
   Returns { promise, stop }; the promise resolves (never rejects) with 'swapped', 'landed', 'failed', 'cancelled' or
   'stopped'. */
export function follow_signup_copy(opts) {
  var appState = opts.appState;
  var stashes = opts.stashes || appState.stashes;
  var spot = opts.spot;
  var copyAsHome = opts.copyAsHome || copy_or_reuse_as_home;
  var discardCopy = opts.discardCopy || discard_cancelled_copy;
  var track = opts.track || function(url, cb) { return progress_tracker.track({ status_url: url }, cb); };
  var untrack = opts.untrack || function(id) { progress_tracker.untrack(id); };
  var call = function(name, arg) { if (typeof opts[name] === 'function') { opts[name](arg); } };
  var follow = { stopped: false, step: null, timer: null };
  var settle = null;
  follow.promise = new RSVP.Promise(function(resolve) { settle = resolve; });
  var end = function(outcome) {
    if (follow.stopped) { return; }
    follow.stopped = true;
    if (follow.timer) { timers.clear(follow.timer); follow.timer = null; }
    if (follow.step && !follow.step.over) { follow.step.over = true; if (follow.step.id) { untrack(follow.step.id); } follow.step = null; }
    _follows = _follows.filter(function(f) { return f !== follow; });
    if (outcome !== 'stopped') { call('onEnded', outcome); }
    settle(outcome);
  };
  follow.stop = function() { end('stopped'); };
  var home_moved = function() {
    var home = opts.user && opts.user.get && opts.user.get('preferences.home_board');
    return !home || home.key !== spot.key;
  };
  var cancelled = function() { return owner_gone(appState) || home_copy_superseded(appState, spot) || home_moved(); };

  var swap = function(home) {
    follow.timer = null;
    if (follow.stopped) { return; }
    if (owner_gone(appState)) { return end('stopped'); }
    var on_screen = appState.get('speak_mode') && appState.get('currentBoardState.key') === spot.key;
    if (!on_screen || !can_switch_in_place(appState)) { return end('landed'); }
    if (!quiet_now(appState, opts.busy)) { follow.timer = timers.set(function() { swap(home); }, SWAP_RETRY_MS); return; }
    appState.jump_to_root_board();
    call('onSwapped', home);
    end('swapped');
  };
  var adopt = function() {
    if (cancelled()) { return end('cancelled'); }
    var started_at = new Date();
    RSVP.resolve(copyAsHome(opts.board, opts.user, opts.locale, { isCancelled: cancelled })).then(function(home) {
      if (follow.stopped) { return; }
      adopt_landed_copy(appState, stashes, spot, home);
      call('onLanded', home);
      swap(home);
    }, function(err) {
      if (follow.stopped) { return; }
      if (err && err.cancelled) {
        var ids = err.new_board_ids || [];
        if (ids.length) { RSVP.resolve(discardCopy(ids, opts.user, started_at, err.board, err.session_user_id)).then(null, function() {}); }
        return end('cancelled');
      }
      if (!home_copy_superseded(appState, spot)) { appState.set('home_copy_pending', null); }
      call('onFailed', err);
      end('failed');
    });
  };
  var follow_job = function() {
    follow.timer = null;
    if (follow.stopped) { return; }
    if (cancelled()) { return end('cancelled'); }
    var step = { id: null, over: false };
    var finish_step = function() {
      step.over = true;
      if (step.id) { untrack(step.id); }
      if (follow.step === step) { follow.step = null; }
    };
    follow.step = step;
    step.id = track(opts.status_url, function(event) {
      if (follow.stopped || step.over) { return; }
      if (cancelled()) { return end('cancelled'); }
      if (event && event.finished_at) {
        finish_step();
        adopt();
      } else if (progress_tracker.is_terminal(event)) {
        // progress_tracker gave up without the job's end (no answer, or one it could not read): ask again later.
        finish_step();
        follow.timer = timers.set(follow_job, RETRACK_MS);
      }
    });
    if (step.over && step.id) { untrack(step.id); } // it answered before track() returned its id
  };
  _follows.push(follow);
  follow_job();
  return follow;
}

// For the test harness: stops every follow (its timer and its progress poll).
export function stop_all_follows() {
  _follows.slice().forEach(function(f) { f.stop(); });
}
