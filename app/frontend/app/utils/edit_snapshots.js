import $ from 'jquery';
import { get as emberGet } from '@ember/object';

// The board editor's undo and redo states (utils/edit_manager.js clone_state) hold copies of the
// buttons on screen. change_button also writes each edit into board.buttons, and Modern relabels the
// buttons on screen from board.buttons whenever they change (controllers/user/board-detail.js
// _apply_shift_to_ordered_buttons, through board.contextualized_buttons -> translated_buttons). So each
// state also keeps the board.buttons it was taken with, and undo or redo puts that back; otherwise the
// relabel brings the undone edit straight back and Save stores it.

function copy(buttons) {
  return $.extend(true, [], buttons || []);
}

export function snapshot_board_buttons(board) {
  var buttons = board && board.get && board.get('buttons');
  return buttons ? copy(buttons) : null;
}

// In place, the way change_button writes board.buttons, so nothing watching the array is told to
// rebuild the buttons on screen from it. last_cb and fast_html are cleared as change_button does, so
// contextualized_buttons reads the restored list.
export function restore_board_buttons(board, state) {
  var buttons = board && board.get && board.get('buttons');
  if(!state || !state.board_buttons || !buttons || !buttons.splice) { return; }
  buttons.splice.apply(buttons, [0, buttons.length].concat(copy(state.board_buttons)));
  board.set('last_cb', null);
  if(board.get('fast_html')) { board.set('fast_html', null); }
}

// A picture or sound landing after an undo is put into the redo states (utils/pending_media.js
// land_media_in_snapshots); this puts its ids into those states' board.buttons copy as well.
export function land_in_board_buttons(state, id, changes) {
  (state && state.board_buttons || []).forEach(function(button) {
    if(!button || String(button.id) !== String(id)) { return; }
    ['image_id', 'sound_id'].forEach(function(key) {
      if(Object.prototype.hasOwnProperty.call(changes, key)) { button[key] = changes[key]; }
    });
  });
}

// What a button holds that its raw() leaves out but Save still reads (utils/edit_manager.js process_for_saving)
// or the editor needs. Without these, undoing one edit dropped another button's unsaved level or translation.
// Kept here, not in Button.attributes, which change_button, clear_button and the stash also act on.
var UNSAVED_KEYS = ['level_style', 'hidden_level', 'link_disabled_level', 'level_json', 'level_form_basis', '_pending_cascade_level',
  'translations', 'translations_hash', 'user_modified', 'suggested_part_of_speech', 'painted_part_of_speech'];

// For clone_state: completes `raw`, the values a copy of `button` is made from, before the copy is made.
export function complete_copy(button, raw) {
  UNSAVED_KEYS.forEach(function(key) {
    var value = emberGet(button, key);
    if(value !== undefined && value !== null) { raw[key] = value; }
  });
  // Opening Button Settings sets 'none' on a button that has no levels; Save reads that as "remove its levels".
  if(raw.level_style === 'none' && !Object.keys(raw.level_modifications || {}).length) { delete raw.level_style; }
  // The level preview hides buttons for show and keeps the real value here (edit_manager.js apply_preview_level).
  if(button._preview_original_hidden !== undefined) { raw.hidden = button._preview_original_hidden; }
  // Some settings are edited in place (a video's start time, a level rule), which would change the copy as well.
  Object.keys(raw).forEach(function(key) {
    if(Array.isArray(raw[key])) {
      raw[key] = $.extend(true, [], raw[key]);
    } else if($.isPlainObject(raw[key])) {
      raw[key] = $.extend(true, {}, raw[key]);
    }
  });
}

// After undo or redo: the copies hold real hidden values, so a level preview still on is drawn again.
export function redraw_level_preview(manager) {
  var controller = manager.controller;
  var level = controller.get('preview_levels_mode') && parseInt(controller.get('preview_level'), 10);
  if(level) { manager.apply_preview_level(level); }
}
