import { getOwner } from '@ember/application';
import modal from './modal';
import scanner from './scanner';
import buttonTracker from './raw_events';

/* A QUIET MOMENT: when the board on screen may be replaced without disturbing the person using it (Traci, 2026-12-12:
   "only between taps, never while someone is building a sentence"). Not in edit mode, nothing in the sentence bar, no
   finger down, no dialog or board preview open, no guided-tour step showing, not scanning, and no button tapped for
   QUIET_MS. Dwell and switch-scanning users select by holding still or by a timed sweep, so no moment is safely
   "between taps": for them nothing is replaced in place (can_switch_in_place), and the new board shows the next time
   they open it.

   The same rule as stage E's utils/board_freshness.js is_quiet / in_place_allowed (PR #1558, not on develop when this
   was written, 2026-12-13): it reads the same signals. Merge the two into one helper once #1558 lands
   (docs/task-management/2026-12-13_start-talking-at-once.md). */
export var QUIET_MS = 1500;

// The things outside the app state that make a moment not quiet, read through one object so a test can set them.
export var signals = {
  pressing: function() { return !!buttonTracker.buttonDown; }, // a finger or pointer is down on a button (utils/raw_events.js)
  dialog_open: function() { return !!(modal.is_open() || modal.board_preview_open()); },
  scanning: function() { return !!scanner.actively_scanning(); },
  // The guided-tour popover is portaled to <body> as .shepherd-element (utils/raw_events.js, the tour click guard).
  tour_open: function() { return typeof document !== 'undefined' && !!document.querySelector('.shepherd-element'); }
};

// Whether this person may have the board on screen replaced at all (no dwell, no switch scanning).
export function can_switch_in_place(appState) {
  if (!appState || typeof appState.get !== 'function') { return false; }
  return !appState.get('currentUser.preferences.device.dwell') && !appState.get('currentUser.preferences.device.scanning');
}

// Whether now is a quiet moment. `busy` (optional) is the page's own state: Modern's board page keeps its own sentence
// and edit mode (page_busy, below).
export function quiet_now(appState, busy, now) {
  if (!appState || typeof appState.get !== 'function') { return false; }
  if (appState.get('edit_mode')) { return false; }
  var list = appState.get('button_list');
  if (list && list.length > 0) { return false; }
  if (signals.pressing() || signals.dialog_open() || signals.scanning() || signals.tour_open()) { return false; }
  if (typeof busy === 'function' && busy()) { return false; }
  var last = appState.get('last_activation') || 0;
  return (now || Date.now()) - last >= QUIET_MS;
}

/* Modern's board page holds its own sentence (`sentence_parts`, which can carry words that never reach
   app_state.button_list: quick phrases, Phrase Builder; controllers/user/board-detail.js) and its own `edit_mode`.
   Busy while either is in use. Only read while that page is the current route, so no controller is made for Basic. */
export function page_busy(appState, router) {
  return function() {
    var name = (router && router.get ? router.get('currentRouteName') : router && router.currentRouteName) || '';
    if (name.indexOf('board-detail') === -1) { return false; }
    var owner = appState && getOwner(appState);
    var controller = owner && typeof owner.lookup === 'function' ? owner.lookup('controller:user/board-detail') : null;
    if (!controller) { return true; }
    return !!controller.get('edit_mode') || (controller.get('sentence_parts') || []).length > 0;
  };
}
