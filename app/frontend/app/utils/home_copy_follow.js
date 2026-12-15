import RSVP from 'rsvp';
import progress_tracker from './progress_tracker';
import { owner_gone } from './live_service';
import { copy_or_reuse_as_home, discard_cancelled_copy, signed_in_user_id } from './board-copy';
import { can_switch_in_place, quiet_now } from './quiet_moment';
import backend_user_id, { same_person } from './backend_user_id';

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
      progress answer with `finished_at` (an errored job sets it too, app/models/progress.rb#error!). No copy is made
      while the job runs, so there is only ever one copy. The job's root board exists seconds into the job, but its
      folder links are rewritten until the job ends (app/services/board_set_copier.rb), so it is not adopted earlier.
      When progress_tracker gives up (no answer after its retries: offline, server down), that is not the job's end:
      it tracks again after RETRACK_MS. progress_tracker polls every 2.5 s; after FAST_POLL_FOR_MS the follow asks
      only every SLOW_POLL_MS.
      A job that never ends (its worker died: Progress rows are never reaped) is not followed for ever. The follow
      stops at FOLLOW_CAP_MS (60 minutes; the sign-up jobs took 9-10 minutes each on staging under the P8 backlog and
      people waited 25+ minutes, so 60 is over twice the longest seen) and then falls back to copy_or_reuse_as_home,
      as the welcome card did before (it reuses the copy if one is there, else copies). The server itself reports a
      started job that has not moved for 2 hours as errored without finished_at (lib/json_api/progress.rb); that answer
      (it carries the progress `id`, which progress_tracker's own give-ups do not) ends the follow as an errored job.
   2. Then the usual copy_or_reuse_as_home (utils/board-copy.js), which finds the job's copy and saves it as the home
      board; it copies only when the ended job left no copy. Its lookup is strict: a lookup that fails (offline, a
      server error) is asked again up to LOOKUP_RETRIES times, LOOKUP_RETRY_MS apart, and never makes a second copy.
      A job that ended in an ERROR left a half-made copy (its root is saved first), so that copy is not reused: a
      fresh copy is made instead (`fresh`), as copy_or_reuse_as_home does when there is none.
   3. If the library board is still on screen in Speak Mode, switch to the copy at a quiet moment
      (utils/quiet_moment.js), trying again every SWAP_RETRY_MS; never for dwell or switch-scanning users, who get it
      on their next open (Home and the home board already name the copy). Leaving that board, or Speak Mode, ends it.
   Cancelled (nothing is saved) once the marker is superseded, the home board is no longer the library board (picked
   elsewhere meanwhile), someone else is signed in (signed_in_user_id at the start), or the app that started it is
   torn down. Without a status_url (the job already ended: the resume on app load, utils/tours/start_talking.js)
   step 2 runs at once. Every timer keeps its handle; stop() ends it all,
   and the test harness stops every follow before each test (stop_all_follows, tests/helpers/jasmine.js). */

export var RETRACK_MS = 30 * 1000;
export var SWAP_RETRY_MS = 1000;
export var FAST_POLL_FOR_MS = 2 * 60 * 1000;
export var SLOW_POLL_MS = 20 * 1000;
export var FOLLOW_CAP_MS = 60 * 60 * 1000;
export var LOOKUP_RETRIES = 5;
export var LOOKUP_RETRY_MS = 15 * 1000;
export var PEEK_MS = 3000;

// The timer functions and clock this module uses, so a test can run them by hand.
export var timers = {
  set: function(fn, ms) { return window.setTimeout(fn, ms); },
  clear: function(handle) { window.clearTimeout(handle); },
  now: function() { return Date.now(); }
};

// A sign-up job that ended well (finished, not errored): its copy is complete.
export function job_done_ok(event) {
  return !!(event && event.finished_at && event.status !== 'errored');
}

var default_track = function(url, cb) { return progress_tracker.track({ status_url: url }, cb); };
var default_untrack = function(id) { progress_tracker.untrack(id); };

export function home_copy_superseded(appState, spot) {
  var pending = appState.get('home_copy_pending');
  return !pending || pending.key !== spot.key;
}

/* `user` (optional): whose copy landed. In a speak-as session (a supervisor speaking as a communicator,
   `speakModeUser`) the Speak Mode home belongs to that other person, so it is left alone (P11 round 3, F7). */
export function adopt_landed_copy(appState, stashes, spot, home, user) {
  if (!home_copy_superseded(appState, spot)) { appState.set('home_copy_pending', null); }
  clear_temporary_home(stashes, spot);
  if (user && speaking_as_other(appState, user)) { return; }
  var root = stashes && stashes.get('root_board_state');
  if (home && root && root.key === spot.key) { stashes.persist('root_board_state', { id: home.get('id'), key: home.get('key') }); }
}

// Speak Mode is speaking as someone other than `user` (a speak-as session). Unknown ids never count as "other".
export function speaking_as_other(appState, user) {
  var speaker = appState.get('speak_mode') && appState.get('speakModeUser');
  if (!speaker) { return false; }
  var me = appState.get('sessionUser');
  return !!(backend_user_id(speaker) && backend_user_id(user)) && !same_person(speaker, user, me);
}

/* THE DURABLE MARK THAT A HOME BOARD IS TEMPORARY (P11 round 3, F1). A home board equal to the library starter is
   not, by itself, a temporary one: Set Home Board's "Use the Existing Board" (components/set-as-home.js) stores the
   same {id, key} on purpose. So the two temporary saves ("Start talking now" on the library board, and the trial
   bar's "Use this board" for yourself) write this mark, and the resume on app load (utils/tours/start_talking.js
   resume_home_copy) acts only when it is there. It lives in the device stash (`stashes.persist`, which survives a
   reload; utils/_stashes.js setup reads every stored key back), keyed by the person's backend id:
   { user_id, id, key }. Cleared when the copy is adopted (adopt_landed_copy), when the person deliberately chooses a
   home board (forget_temporary_home, components/set-as-home.js), when the resume finds the home board is another
   board, and at sign-out (services/session.js invalidate flushes the whole stash). Device-local: another device
   does not resume; its home board stays the library board until this device adopts the copy and saves it. */
export var TEMPORARY_HOME_STASH = 'temporary_home';

export function mark_temporary_home(stashes, user, spot) {
  var person = backend_user_id(user);
  if (!stashes || typeof stashes.persist !== 'function' || !spot || !person || person === 'self') { return; }
  stashes.persist(TEMPORARY_HOME_STASH, { user_id: person, id: spot.id, key: spot.key });
}

function temporary_mark(stashes) {
  return (stashes && typeof stashes.get === 'function' && stashes.get(TEMPORARY_HOME_STASH)) || null;
}

// The mark names this person and this home board (by key).
export function is_temporary_home(stashes, user, home) {
  var mark = temporary_mark(stashes);
  var person = backend_user_id(user);
  return !!(mark && home && person && mark.user_id === person && mark.key === home.key);
}

// Clears the mark; with `spot`, only a mark for that board (a newer temporary choice keeps its own).
export function clear_temporary_home(stashes, spot) {
  var mark = temporary_mark(stashes);
  if (!mark || (spot && mark.key !== spot.key)) { return; }
  stashes.persist(TEMPORARY_HOME_STASH, null);
}

/* The person chose a home board themself: no temporary home is pending any more, on this device (the mark) or in
   this session (`home_copy_pending`, so a running follow is superseded and saves nothing). */
export function forget_temporary_home(appState, stashes) {
  if (appState && appState.get && appState.get('home_copy_pending')) { appState.set('home_copy_pending', null); }
  clear_temporary_home(stashes);
}

var _follows = [];

/* opts: { appState, user, board (the library board record), spot ({id, key} of it), locale, status_url (none: the job
   already ended), busy (optional fn, utils/quiet_moment.js page_busy), onLanded(home), onSwapped(home), onFailed(err),
   onCapped() (the follow gave up waiting: release the status), onEnded(), and for tests: copyAsHome, discardCopy,
   track, untrack }.
   Returns { promise, stop }; the promise resolves (never rejects) with 'swapped', 'landed', 'failed', 'cancelled' or
   'stopped'. */
export function follow_signup_copy(opts) {
  var appState = opts.appState;
  var stashes = opts.stashes || appState.stashes;
  var spot = opts.spot;
  var copyAsHome = opts.copyAsHome || copy_or_reuse_as_home;
  var discardCopy = opts.discardCopy || discard_cancelled_copy;
  var track = opts.track || default_track;
  var untrack = opts.untrack || default_untrack;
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
  /* The live record of the person (P11 round 3, F2): the session user can be held by a record keyed 'self' and by one
     keyed by the real id (utils/backend_user_id.js), and app state's currentUser is the one the app reads and saves
     (Preferences included). So the follow reads and saves currentUser when it is the same person, else opts.user. */
  var person = function() {
    var live = appState.get('currentUser');
    return (live && live !== opts.user && same_person(live, opts.user, appState.get('sessionUser'))) ? live : opts.user;
  };
  var home_moved = function() {
    var who = person();
    var home = who && who.get && who.get('preferences.home_board');
    return !home || home.key !== spot.key;
  };
  var started_for = signed_in_user_id();
  var other_person = function() { return !!started_for && signed_in_user_id() !== started_for; };
  var cancelled = function() { return owner_gone(appState) || home_copy_superseded(appState, spot) || home_moved() || other_person(); };
  var started = timers.now();
  var past = function(ms) { return timers.now() - started >= ms; };
  var lookups = 0;

  var swap = function(home) {
    follow.timer = null;
    if (follow.stopped) { return; }
    if (owner_gone(appState)) { return end('stopped'); }
    var on_screen = appState.get('speak_mode') && appState.get('currentBoardState.key') === spot.key && !speaking_as_other(appState, person());
    if (!on_screen || !can_switch_in_place(appState)) { return end('landed'); }
    if (!quiet_now(appState, opts.busy)) { follow.timer = timers.set(function() { swap(home); }, SWAP_RETRY_MS); return; }
    appState.jump_to_root_board();
    call('onSwapped', home);
    end('swapped');
  };
  // how: 'ended' (the job finished), 'errored' (it ended in an error, or the server reports it dead) or 'capped'.
  var adopt = function(how) {
    follow.timer = null;
    if (follow.stopped) { return; }
    if (cancelled()) { return end('cancelled'); }
    var started_at = new Date();
    var copy_opts = { isCancelled: cancelled, strict_lookup: true, fresh: how === 'errored' };
    var who = person();
    RSVP.resolve(copyAsHome(opts.board, who, opts.locale, copy_opts)).then(function(home) {
      if (follow.stopped) { return; }
      adopt_landed_copy(appState, stashes, spot, home, who);
      call('onLanded', home);
      swap(home);
    }, function(err) {
      if (follow.stopped) { return; }
      if (err && err.cancelled) {
        var ids = err.new_board_ids || [];
        if (ids.length) { RSVP.resolve(discardCopy(ids, who, started_at, err.board, err.session_user_id)).then(null, function() {}); }
        return end('cancelled');
      }
      // The lookup failed (offline, a server error): ask again rather than copy (copy_or_reuse_as_home strict_lookup).
      if (err && err.lookup_failed && lookups < LOOKUP_RETRIES) {
        lookups++;
        follow.timer = timers.set(function() { adopt(how); }, LOOKUP_RETRY_MS);
        return;
      }
      if (!home_copy_superseded(appState, spot)) { appState.set('home_copy_pending', null); }
      call('onFailed', err);
      end('failed');
    });
  };
  var cap = function() { call('onCapped'); adopt('capped'); };
  var follow_job = function() {
    follow.timer = null;
    if (follow.stopped) { return; }
    if (cancelled()) { return end('cancelled'); }
    if (past(FOLLOW_CAP_MS)) { return cap(); }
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
        adopt(progress_tracker.is_errored(event) ? 'errored' : 'ended');
      } else if (event && event.id && progress_tracker.is_errored(event)) {
        // The server's own answer: a job that stopped moving (lib/json_api/progress.rb). Its copy is half made.
        finish_step();
        adopt('errored');
      } else if (progress_tracker.is_terminal(event)) {
        // progress_tracker gave up without the job's end (no answer, or one it could not read): ask again later.
        finish_step();
        follow.timer = timers.set(follow_job, RETRACK_MS);
      } else if (past(FOLLOW_CAP_MS)) {
        finish_step();
        cap();
      } else if (past(FAST_POLL_FOR_MS)) {
        // Still running after the first minutes: ask less often.
        finish_step();
        follow.timer = timers.set(follow_job, SLOW_POLL_MS);
      }
    });
    if (step.over && step.id) { untrack(step.id); } // it answered before track() returned its id
  };
  _follows.push(follow);
  if (opts.status_url) { follow_job(); } else { adopt('ended'); }
  return follow;
}

/* ONE LOOK AT THE SIGN-UP JOB before "Start talking now" chooses the library board (utils/tours/start_talking.js): a
   job that has already ended well is adopted directly. Resolves with the first progress answer, or null after
   PEEK_MS or a give-up, or {stopped: true} when the harness stops it. Never rejects; the poll and timer always end. */
export function peek_signup_job(status_url, opts) {
  opts = opts || {};
  var track = opts.track || default_track;
  var untrack = opts.untrack || default_untrack;
  var entry = {};
  var done = false;
  var id = null;
  var timer = null;
  var settle = null;
  var promise = new RSVP.Promise(function(resolve) { settle = resolve; });
  var finish = function(result) {
    if (done) { return; }
    done = true;
    if (timer) { timers.clear(timer); timer = null; }
    if (id) { untrack(id); }
    _follows = _follows.filter(function(f) { return f !== entry; });
    settle(result);
  };
  entry.stop = function() { finish({ stopped: true }); };
  _follows.push(entry);
  timer = timers.set(function() { timer = null; finish(null); }, PEEK_MS);
  id = track(status_url, function(event) { finish(event || null); });
  if (done && id) { untrack(id); }
  return promise;
}

// For the test harness: stops every follow and every peek (its timer and its progress poll).
export function stop_all_follows() {
  _follows.slice().forEach(function(f) { f.stop(); });
}
