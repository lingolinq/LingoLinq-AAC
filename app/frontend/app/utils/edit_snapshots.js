import $ from 'jquery';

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
