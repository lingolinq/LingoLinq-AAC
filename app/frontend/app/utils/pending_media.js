import { set as emberSet, get as emberGet } from '@ember/object';
import RSVP from 'rsvp';
import { land_in_board_buttons } from './edit_snapshots';

// Tracks every picture or sound upload still running on a board button, so board Save can wait
// for them (utils/save_after_media.js) and so an upload whose edit session ended never lands.
//
// Each operation calls begin_pending_media(button, field, kind) on the button it started from and
// keeps the returned token, then calls finish_pending_media(token, outcome) once, however it ends:
// - field: 'pending_image' or 'pending_sound', the flag the button shows while it runs
//   (utils/button.js `pending`; the "Saving..." label in button-settings.hbs);
// - kind: 'user' for a picture picked in button settings, a dropped image or a sound; 'auto' for
//   the automatic symbol lookup (editManager.lucky_symbols), whose errors stay silent;
// - outcome: 'landed' (applied), 'failed' (did not arrive), 'superseded' (something else replaced
//   it). A fourth, 'cancelled', is set only by cancel_pending_media(): when the edit session ends
//   (leaving edit mode, a board change, "Save without it"). Every place that applies an upload
//   checks is_cancelled(token) first and writes nothing for a cancelled one.
//
// The per-button flag stays true while any operation on that button for that field is live.
// Other writers still lower the flags directly (clear_image and the license branches in
// services/content-grabbers.js, the button rebuild in utils/edit_manager.js); they never raise
// them, and the registry below, not the flags, is what Save waits on, so a flag left true with no
// live operation never holds Save. Undo and redo rebuild the buttons (edit_manager clone_state):
// rebind_pending_media raises the flag again on the rebuilt button, and lower_flag lowers it there.
var live = new Set();
// Each waiter counts only the operations that end after it started waiting, so an upload that
// failed earlier (and was already reported) never blocks a later Save.
var waiters = [];

function blank() {
  return {landed: 0, failed: 0, superseded: 0, cancelled: 0};
}

var settable = function(button) {
  return !!button && typeof button === 'object' && !button.isDestroyed && !button.isDestroying;
};

// The button the operation began on, then any undo/redo rebuilt for it (rebind_pending_media).
var shown_on = function(token) {
  return [token.button].concat(token.rebound || []);
};

var lower_flag = function(token) {
  shown_on(token).forEach(function(button) {
    if(!settable(button)) { return; }
    var still = false;
    live.forEach(function(other) {
      if(other.field === token.field && shown_on(other).indexOf(button) !== -1) { still = true; }
    });
    if(!still) { emberSet(button, token.field, false); }
  });
};

var notify = function() {
  if(live.size > 0 || waiters.length === 0) { return; }
  var ready = waiters;
  waiters = [];
  // The automatic lookup ends its operation BEFORE the afterRender that writes the button's
  // image_id (utils/edit_manager.js lucky_symbols), in the same run loop. Ember flushes every
  // queue of that run loop, afterRender included, inside the current task, so a microtask queued
  // here runs after it: a save that runs on this answer sees the applied picture.
  Promise.resolve().then(function() {
    ready.forEach(function(waiter) { waiter.resolve(waiter.counts); });
  });
};

export function begin_pending_media(button, field, kind) {
  if(!settable(button)) { return null; }
  var token = {button: button, field: field || 'pending_image', kind: kind || 'user', done: false, cancelled: false};
  live.add(token);
  emberSet(button, token.field, true);
  return token;
}

export function finish_pending_media(token, outcome) {
  if(!token || token.done) { return; }
  token.done = true;
  live.delete(token);
  outcome = outcome || 'landed';
  // A picture that landed on the button but is still not stored (services/content-grabbers.js
  // ask_server_to_fetch) did not upload: Save says so instead of saving a board that loses it.
  if(outcome === 'landed' && token.image && emberGet(token.image, 'picture_not_saved') === true) { outcome = 'failed'; }
  // A lookup the person did not start (the automatic symbol) failing is not a failed upload: its
  // errors are silent by design (utils/edit_manager.js lucky_symbols), so it is not counted.
  var counted = !(outcome === 'failed' && token.kind !== 'user');
  if(counted) {
    waiters.forEach(function(waiter) {
      if(waiter.counts[outcome] !== undefined) { waiter.counts[outcome]++; }
    });
  }
  lower_flag(token);
  notify();
}

export function cancel_pending_media() {
  var cancelling = Array.from(live);
  cancelling.forEach(function(token) { token.cancelled = true; });
  cancelling.forEach(function(token) { finish_pending_media(token, 'cancelled'); });
}

export function is_cancelled(token) {
  return !!(token && token.cancelled);
}

export function has_live_media() {
  return live.size > 0;
}

export function when_media_settled() {
  return new RSVP.Promise(function(resolve) {
    waiters.push({resolve: resolve, counts: blank()});
    if(live.size === 0) {
      notify();
    }
  });
}

// After undo or redo replaced the board's buttons (utils/edit_manager.js), shows each running
// operation on the button now holding its id. find(id) returns the current button. A token on a
// plain {id} (a dropped image, which shows its own spinner) is left as it is.
export function rebind_pending_media(find) {
  live.forEach(function(token) {
    if(!token.button || typeof token.button.get !== 'function') { return; }
    var next = find(emberGet(token.button, 'id'));
    if(!settable(next) || shown_on(token).indexOf(next) !== -1) { return; }
    token.rebound = (token.rebound || []).concat([next]);
    emberSet(next, token.field, true);
  });
}

var MEDIA_KEYS = ['image', 'image_id', 'image_url', 'local_image_url', 'sound', 'sound_id', 'local_sound_url'];

// Called by editManager.change_button with its options. A landing upload passes its token as
// options._media_landing: its picture or sound then goes on that button in every redo copy (states
// the person undid, which redo brings back after this landing), and the answer (true) tells
// save_state to keep the redo list. Undo copies are never changed: undo goes back in time, and the
// landing's own undo step (taken without the media) is the newest, so every older copy predates it,
// including another landing's own step. A second call for the same landing (the afterRender re-apply
// in services/content-grabbers.js) updates only the copies the first one changed.
export function land_media_in_snapshots(manager, id, options) {
  var token = options && options._media_landing;
  if(!token) { return false; }
  if(options.image) { token.image = options.image; } // for finish_pending_media
  var changes = {};
  MEDIA_KEYS.forEach(function(key) {
    if(Object.prototype.hasOwnProperty.call(options, key)) { changes[key] = options[key]; }
  });
  if(changes.image !== undefined || changes.image_id !== undefined) {
    changes.local_image_url = null;
    if(options._picked_display_url) { changes.image_url = options._picked_display_url; }
  }
  if(changes.sound !== undefined || changes.sound_id !== undefined) { changes.local_sound_url = null; }
  // empty is recomputed as editManager.check_button does for the current button: a picture landing
  // on an empty cell must not come back through redo still marked empty (styles hide .button.empty).
  var apply = function(button) {
    Object.keys(changes).forEach(function(key) { emberSet(button, key, changes[key]); });
    emberSet(button, 'empty', !emberGet(button, 'label') && !emberGet(button, 'image_id'));
  };
  if(token.landed_on) {
    token.landed_on.forEach(apply);
    return true;
  }
  token.landed_on = [];
  var patch = function(state) {
    if(!state) { return; }
    land_in_board_buttons(state, id, changes);
    state.forEach(function(row) {
      (row || []).forEach(function(button) {
        if(button && String(emberGet(button, 'id')) === String(id)) {
          apply(button);
          token.landed_on.push(button);
        }
      });
    });
  };
  (manager.get('future') || []).forEach(patch);
  return true;
}

// True while a picture the PERSON chose for button `id` on `board` is still saving: a live 'user'
// token for 'pending_image' (#1399 section 5; components/button-settings.js `_symbol_for_new_label` skips
// the automatic symbol then). An automatic lookup ('auto') or a sound does not count. Ids compare
// loosely (a number and its string). A token on another board's button with the same id does not
// count; the drop's placeholder `{id}` (services/content-grabbers.js) has no board, so it matches on id.
export function person_picture_pending(id, board) {
  return person_pending(id, board, ['pending_image']);
}

// The same for a picture or a sound the person chose (sounds use 'pending_sound', services/content-grabbers.js
// record and upload paths). Ending a Button Settings visit counts either as a change (utils/dialog_edit.js).
export function person_media_pending(id, board) {
  return person_pending(id, board, ['pending_image', 'pending_sound']);
}

function person_pending(id, board, fields) {
  var found = false;
  live.forEach(function(token) {
    if(found || token.kind !== 'user' || fields.indexOf(token.field) < 0 || !token.button) { return; }
    if(emberGet(token.button, 'id') != id) { return; }
    var token_board = emberGet(token.button, 'board');
    if(!token_board || token_board === board) { found = true; }
  });
  return found;
}

// Tests only: the registry is a module singleton.
export function reset_pending_media() {
  live = new Set();
  waiters = [];
}
