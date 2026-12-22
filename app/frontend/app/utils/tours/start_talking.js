/**
 * "START TALKING NOW" (2026-10-12, tour redesign: docs/task-management/2026-10-12_tour-redesign.md).
 *
 * The communicator welcome's primary button: "We'll set up Vocal Flair 60. You can change it anytime."
 * For someone who already has a home board it opens that board and changes nothing. Otherwise, their own
 * copy of Vocal Flair 60 (the signup provisioner already makes one, lib/system_board_sources.rb
 * SIGNUP_LIBRARY_SLUGS) becomes their home board, through the same copy-or-reuse as "Pick this Board"
 * (utils/board-copy.js), so an existing copy is reused rather than duplicated. Then Speak Mode opens on it
 * through app-state#home_in_speak_mode, which opens the board page for the user's view (Basic or Modern).
 *
 * `withTour` ("Take a quick tour (1 min)") also arms the communicator board tour for that board
 * (tour_offer.js#arm_board_tour: Modern's board-detail speak flags, or Basic's board-alt flag, both read by
 * components/guided-tour.js), and counts as the one-time tour offer.
 *
 * Every collaborator is injectable, so tests can observe each step.
 */
import RSVP from 'rsvp';
import i18n from '../i18n';
import modal from '../modal';
import { copy_or_reuse_as_home, findExistingUserCopy } from '../board-copy';
import { sync_after_home_change } from '../home_board';
import { same_person } from '../backend_user_id';
import { arm_board_tour, mark_tour_offered } from './tour_offer';
import { saveHomeBoard } from '../home_board';
import { follow_signup_copy, peek_signup_job, job_done_ok, mark_temporary_home, is_temporary_home, clear_temporary_home } from '../home_copy_follow';
import { page_busy } from '../quiet_moment';
import { getOwner } from '@ember/application';

import { STARTER_BOARD_KEY } from '../starter_board';
export { STARTER_BOARD_KEY };

export function start_talking_now(opts) {
  var appState = opts.appState;
  var user = opts.user || appState.get('currentUser');
  var findBoard = opts.findBoard || function(key) { return window.LingoLinq.store.findRecord('board', key); };
  var copyAsHome = opts.copyAsHome || copy_or_reuse_as_home;
  var showError = opts.showError || function(msg) { modal.error(msg); };
  if (!user) { return RSVP.resolve(null); }
  if (appState.show_loading_overlay) { appState.show_loading_overlay(i18n.t('loading_your_board', "Loading your board...")); }
  var hide = function() { if (appState.hide_loading_overlay) { appState.hide_loading_overlay(); } };
  // ALREADY HAS A HOME BOARD (adversary review, 2026-10-13): open that one. A manual "Take a tour" shows
  // the same welcome card, and copying here replaced the home board an SLP had set up.
  var current = user.get && user.get('preferences.home_board');
  var status_url = signup_copy_url(user, opts.persistence);
  var copy_path = function() {
    return RSVP.resolve(findBoard(STARTER_BOARD_KEY)).then(function(board) {
      return copyAsHome(board, user, appState.get('label_locale'));
    }).then(function(home) {
      // Their first home board is on the device only after a sync saves it (utils/home_board.js#sync_after_home_change,
      // as the picker does; #1312). Only for the signed-in person's own: the session user may be keyed 'self' or by id.
      var me = appState.get('sessionUser');
      if (same_person(user, me, me)) { sync_after_home_change(opts.persistence); }
      return home;
    });
  };
  // One look at the sign-up job first: one that already ended well is reused directly, with no library-board detour.
  var peekJob = opts.peekJob || peek_signup_job;
  var ready = (current && current.key) ? RSVP.resolve({ id: current.id, key: current.key }) :
    status_url ? RSVP.resolve(peekJob(status_url)).then(function(event) {
      if (event && event.stopped) { return RSVP.reject({ stopped: true }); }
      return job_done_ok(event) ? copy_path() : speak_on_library_board(opts, user, findBoard, status_url);
    }) :
    copy_path();
  return ready.then(function(home) {
    var key = home.get ? home.get('key') : home.key;
    var id = home.get ? home.get('id') : home.id;
    if (opts.withTour) {
      arm_board_tour(appState, user, key);
      // They chose the tour, so the offer after their first message (tour_offer.js) is not needed.
      mark_tour_offered(user);
    }
    hide();
    appState.home_in_speak_mode({ user: user, force_board_state: { id: id, key: key } });
    if (home.start_follow) { home.start_follow(); }
    return home;
  }, function(err) {
    hide();
    if (err && err.stopped) { return null; } // the test harness stopped the look at the job
    showError((typeof err === 'string' && err) ? err : i18n.t('start_talking_failed', "We couldn't set up your board. Please choose one."));
    if (opts.router) { opts.router.transitionTo('board-picker'); }
    return null;
  });
}

/* SPEAK AT ONCE WHILE THE SIGN-UP COPY IS STILL BEING MADE (P11, docs/task-management/2026-12-13_start-talking-at-once.md).
   Sign-up queues the copy of the starter board (lib/user_board_provisioner.rb); behind a busy worker it can take many
   minutes, and waiting for it left the person with no board. So, online, with that copy still listed as running
   (`pending_signup_copies`, utils/board-copy.js#wait_for_signup_copy) and no home board yet:
   - the library starter board itself (the board their copy is made from) is saved as their home board and Speak Mode
     opens on it at once, as the trial bar's "Use this board" for yourself does (components/trial-bar.js#_performUse,
     the same `home_copy_pending` marker);
   - no second copy: the sign-up job is followed to its end and its copy is then made the home board
     (utils/home_copy_follow.js#follow_signup_copy);
   - meanwhile a quiet status in the copy drawer (services/copy-progress.js, no percentage; not shown in Speak Mode);
   - the board on screen switches to their copy only at a quiet moment, with a short note.
   Offline, or with no copy running (a ready copy is reused at once), the path above is unchanged. */
function signup_copy_url(user, persistence) {
  if (persistence && persistence.get && persistence.get('online') === false) { return null; }
  var pending = (user && user.get && user.get('pending_signup_copies')) || {};
  return pending[STARTER_BOARD_KEY] || null;
}

function speak_on_library_board(opts, user, findBoard, status_url) {
  var appState = opts.appState;
  var saveHome = opts.saveHome || saveHomeBoard;
  var followCopy = opts.followCopy || follow_signup_copy;
  var locale = appState.get('label_locale');
  var board = null;
  return RSVP.resolve(findBoard(STARTER_BOARD_KEY)).then(function(found) {
    board = found;
    return saveHome(user, board, locale);
  }).then(function() {
    var spot = { id: board.get('id'), key: board.get('key') };
    appState.set('home_copy_pending', spot);
    mark_temporary_home(opts.stashes || appState.stashes, user, spot); // so a later app load knows it is temporary (F1)
    var me = appState.get('sessionUser');
    var mine = same_person(user, me, me);
    if (mine) { sync_after_home_change(opts.persistence); }
    spot.start_follow = function() {
      delete spot.start_follow;
      return start_follow(opts, { user: user, board: board, spot: spot, locale: locale, status_url: status_url, mine: mine, followCopy: followCopy });
    };
    return spot;
  });
}

/* The follow of the sign-up copy, with its quiet status and notes; shared by "Start talking now" and the resume on app
   load (resume_home_copy, below). `f`: { user, board, spot, locale, status_url (none: the job already ended), mine,
   followCopy }. */
function start_follow(opts, f) {
  var appState = opts.appState;
  var board = f.board;
  var status = copy_status(opts, board);
  var notify = opts.notify || function(msg) { modal.notice(msg); };
  var ready_note = function() { notify(i18n.t('own_board_copy_ready', "Your own copy of this board is ready.")); };
  var offline = function() { return !!(opts.persistence && opts.persistence.get && opts.persistence.get('online') === false); };
  return f.followCopy({
    appState: appState, user: f.user, board: board, spot: { id: f.spot.id, key: f.spot.key }, locale: f.locale,
    status_url: f.status_url, busy: page_busy(appState, opts.router),
    onLanded: function() {
      status.clear();
      if (f.mine) { sync_after_home_change(opts.persistence); }
      // Outside Speak Mode the drawer said so; in Speak Mode the note waits for the switch (onSwapped).
      if (!appState.get('speak_mode')) { ready_note(); }
    },
    onSwapped: ready_note,
    onCapped: function() { status.clear(); }, // the follow gave up waiting: the drawer is free for sync cards again
    onFailed: function(err) {
      status.clear();
      // Offline, or a lookup that kept failing, says nothing about the copy: no message; the next app load resumes.
      if (offline() || (err && err.lookup_failed)) { return; }
      var name = board.get('name') || board.get('key');
      (opts.showError || function(msg) { modal.error(msg); })(i18n.t('trial_bar_copy_failed', "%{board} is your home board, but your own copy of it couldn't be made. You can copy it later from Boards.", { board: name }));
    },
    onEnded: function() { status.clear(); }
  });
}

/* RESUME ON APP LOAD (P11 round 2). Closing or reloading the app before the sign-up copy landed left the library
   starter board as the home board for good. Called once per signed-in person when the session user loads
   (services/app-state.js resume_home_copy_on_load). Only when, for the signed-in person's own account (not while
   acting as another user, and not a session that cannot edit it, such as a valet login), online, the home board is
   the library starter itself (STARTER_BOARD_KEY), this device marked that home board as temporary
   (home_copy_follow.js mark_temporary_home: a library starter chosen on purpose in Set Home Board is left alone,
   round 3 F1), and nothing in this session is already following it (`home_copy_pending`):
   - the sign-up copy is still listed as running: follow it, as "Start talking now" does;
   - otherwise, an owned copy of it is found (findExistingUserCopy, strict): adopt it (same follow, step 2 at once);
   - otherwise (or the lookup fails): nothing; no copy is ever made here.
   Same marker, quiet status, quiet-moment switch and note as "Start talking now". Resolves with what it did:
   'none', 'follow' or 'adopt'. */
export function resume_home_copy(opts) {
  var appState = opts.appState;
  var user = opts.user || appState.get('sessionUser');
  var persistence = opts.persistence;
  var session = opts.session;
  var stashes = opts.stashes || appState.stashes;
  var home = user && user.get && user.get('preferences.home_board');
  if (!home || home.key !== STARTER_BOARD_KEY) {
    // The home board changed since this person's mark: drop it (a mark naming someone else is theirs to keep).
    if (home && is_temporary_home(stashes, user, { key: STARTER_BOARD_KEY })) { clear_temporary_home(stashes, { key: STARTER_BOARD_KEY }); }
    return RSVP.resolve('none');
  }
  if (!is_temporary_home(stashes, user, home)) { return RSVP.resolve('none'); }
  if (persistence && persistence.get && persistence.get('online') === false) { return RSVP.resolve('none'); }
  if (session && session.get && session.get('as_user_id')) { return RSVP.resolve('none'); }
  // A session that cannot edit the user (a valet login: app/models/user.rb gives it no 'edit') could not save the copy.
  var perms = user.get('permissions');
  if (perms && !perms.edit) { return RSVP.resolve('none'); }
  if (appState.get('home_copy_pending')) { return RSVP.resolve('none'); }
  var findBoard = opts.findBoard || function(key) { return window.LingoLinq.store.findRecord('board', key); };
  var findCopy = opts.findCopy || function(b, u) { return findExistingUserCopy(b, u, { strict: true }); };
  var followCopy = opts.followCopy || follow_signup_copy;
  var pending = user.get('pending_signup_copies') || {};
  var status_url = pending[STARTER_BOARD_KEY] || null;
  var board = null;
  return RSVP.resolve(findBoard(STARTER_BOARD_KEY)).then(function(found) {
    board = found;
    if (status_url) { return 'follow'; }
    return RSVP.resolve(findCopy(board, user)).then(function(copy) { return copy ? 'adopt' : 'none'; });
  }).then(function(what) {
    if (what === 'none' || appState.get('home_copy_pending')) { return 'none'; }
    var spot = { id: board.get('id'), key: board.get('key') };
    if (spot.key !== STARTER_BOARD_KEY) { return 'none'; }
    appState.set('home_copy_pending', spot);
    start_follow(opts, { user: user, board: board, spot: spot, locale: appState.get('label_locale'), status_url: status_url, mine: true, followCopy: followCopy });
    return what;
  }).then(null, function() { return 'none'; });
}

// The quiet status: the copy drawer, unless it already shows another copy. `quiet` keeps it out of Speak Mode
// (components/copy-progress-drawer.js). No percent is ever passed.
function copy_status(opts, board) {
  var service = opts.copyProgress;
  if (!service) {
    var owner = opts.appState && getOwner(opts.appState);
    service = owner && typeof owner.lookup === 'function' ? owner.lookup('service:copy-progress') : null;
  }
  var token = (service && !service.get('status')) ? service.minimize({ board_key: board.get('name') || board.get('key'), quiet: true }) : null;
  return { clear: function() { if (token !== null) { service.dismiss(token); token = null; } } };
}
