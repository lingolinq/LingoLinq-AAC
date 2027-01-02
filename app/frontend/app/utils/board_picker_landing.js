/**
 * WHERE THE BOARD PICKER SENDS YOU, BY VIEW (2026-09-30).
 *
 * Requested: in Basic, "Try this Board" and "Pick this Board" open the board on the Basic board
 * page (`board-alt`) in normal mode, and picking for a communicator opens their new home board;
 * Modern keeps the Modern board page (board-detail) and the communicator's boards list. The
 * decisions live here, apart from components/board-preview-overlay.js, which also paints the
 * transition overlay and so is hard to test as a whole.
 *
 * Basic goes through the `board` route rather than naming `user.board-alt`: routes/board.js
 * already resolves the board page for the viewer's view (utils/board_view.js), so there is one
 * place that decides it.
 */
import { is_classic } from './view_style';
import backend_user_id, { same_person } from './backend_user_id';

/* Basic lands in normal mode: a Speak Mode left by a reload or Back keeps current_mode 'speak' saved on the
   device, and the Basic board page would open the board in it, where the trial bar hides (staging P5,
   2026-12-13). `appState` is optional so a caller without it lands as before. */
function basic_normal_mode(appState) {
  if(appState && typeof appState.clear_mode === 'function') { appState.clear_mode(); }
}

export function open_picked_board(router, key, viewUser, appState) {
  if(is_classic(viewUser)) { basic_normal_mode(appState); return router.transitionTo('board', key); }
  var parts = key.split('/');
  // Speak (use) mode = the board-detail INDEX route.
  return router.transitionTo('user.board-detail', parts[0], parts.slice(1).join('/'));
}

/* Modern opens the communicator's new home board in Speak Mode, modeling for them (KAN-68, 2026-12-30), the same
   entry as the caseload's Model button (controllers/caseload.js#_enterSpeakModeForSuperviseeId): the supervisor
   sees the board as the communicator will, and taps are logged as modeling, not as the communicator's speech.
   The new key is passed so the landing never depends on whether the communicator's cached record already
   carries it (services/app-state.js#set_speak_mode_user, `board_key`). `model` is { app_state, user_id, board_id } with
   the communicator's backend id; a separate argument from `appState` because the trial bar deliberately passes
   no `appState` (components/trial-bar.js: clearing the mode there could drop edits). Without `model` the
   landing is their boards list, as it was before. */
export function after_pick_for_other(router, key, userName, viewUser, appState, model) {
  if(is_classic(viewUser)) { basic_normal_mode(appState); return router.transitionTo('board', key); }
  if(model && model.app_state && model.user_id && key) {
    // With the board's id too, Speak Mode's root keeps it: Find a Button reads root_board_state.id (components/find-button.js).
    return model.app_state.set_speak_mode_user(model.user_id, true, true, model.board_id ? { id: model.board_id, key: key } : key);
  }
  return router.transitionTo('user.boards', userName);
}

/* A "Try" in Basic: the board tried and the user it would become home for (the communicator when
   the picker was opened for one). Read by components/trial-bar.js on the Basic board
   page; kept in app state because the picker forgets its user when it is left. */
export function mark_basic_try(appState, key, user, name, opts) {
  // The BACKEND id, never 'self': the session user can be held by a 'self'-keyed record and a real-id one
  // (utils/backend_user_id.js), and components/trial-bar.js fetches this id for "Use this board".
  var mark = { key: key, user_id: backend_user_id(user), user_name: user && user.get('user_name') };
  if(name) { mark.name = name; } // so the bar names the tried board inside its folders (2026-10-13)
  if(opts && opts.assign_for_me) { mark.assign_for_me = true; } // tried from "Assign a Home Board For Me": components/trial-bar.js#copies
  appState.set('basic_try_home', mark);
}

/* The trial covers the tried board AND every board reached from it by its folders (2026-10-13, as Modern's
   does: controllers/user/board-detail.js#try_origin_board). A Basic trial browses in normal mode, whose trail
   is app-state's browse history (`get_history`); a new trial starts it empty (board-preview-overlay.js). */
export function basic_try_for(appState, key) {
  var mark = appState.get('basic_try_home');
  if(!mark || !key) { return null; }
  if(mark.key === key) { return mark; }
  var history = (typeof appState.get_history === 'function' && appState.get_history()) || [];
  return history.some(function(h) { return h && h.key === mark.key; }) ? mark : null;
}

export function clear_basic_try(appState) {
  appState.set('basic_try_home', null);
}

/* WHOSE TRY IS ON SCREEN (2026-10-01): 'other' when the board was tried for someone else (an SLP
   choosing for a communicator), 'self' when for the signed-in user (or no user was recorded), null
   when the board on screen was not tried. During a trial either way the trial bar's "Use" (components/trial-bar.js)
   is the one home button: "Set as Home" is hidden (helpers/basic-offers-set-home.js, since 2026-10-14). */
export function basic_try_target(appState) {
  var mark = basic_try_for(appState, appState.get('currentBoardState.key'));
  if(!mark) { return null; }
  // same_person: a mark may hold 'self' (stored before marks held backend ids) or a real id; either is the
  // signed-in user when it resolves to their backend id.
  return (mark.user_id && !same_person(mark.user_id, appState.get('currentUser'), appState.get('sessionUser'))) ? 'other' : 'self';
}
