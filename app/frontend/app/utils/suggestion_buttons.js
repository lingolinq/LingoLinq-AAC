import editManager from './edit_manager';

/* The lookup had no word for these suggestion buttons. Their labels have gone back to what the board says, so
   the word each one offered before must go too: pressing it would say a word it no longer shows. */
export function forget_suggestions(board, buttons) {
  var lookups = board.get('suggestion_lookups') || {};
  var forgotten = {};
  buttons.forEach(function(button) {
    var id = String(button.id);
    if(!lookups[id]) { return; }
    forgotten[id] = { word: lookups[id].word, label: button.original_label || button.label || '' };
    delete lookups[id];
  });
  if(!Object.keys(forgotten).length) { return; }
  var ctrl = editManager.controller;
  if(ctrl && ctrl.get && ctrl.get('is_board_detail')) {
    restore_board_detail_buttons(ctrl, forgotten);
  } else {
    restore_classic_pictures(board, forgotten);
  }
}

// The board-detail view draws its buttons from `ordered_buttons`, where the word was written as the label.
function restore_board_detail_buttons(ctrl, forgotten) {
  var changed = false;
  var rows = (ctrl.get('ordered_buttons') || []).map(function(row) {
    return (row || []).map(function(btn) {
      var was = btn && btn.id != null && forgotten[String(btn.id)];
      if(!was || btn.label !== was.word) { return btn; }
      changed = true;
      return Object.assign({}, ctrl._paint_suggestion_slot(btn, '', null), { label: was.label });
    });
  });
  if(changed) { ctrl.set('ordered_buttons', rows); }
}

// The classic view had the picture swapped in the page itself (update_suggestion_button in models/board.js).
function restore_classic_pictures(board, forgotten) {
  Array.from(document.getElementsByClassName('board')).forEach(function(elem) {
    if(elem.getAttribute('data-id') !== board.get('id')) { return; }
    Array.from(elem.getElementsByClassName('button')).forEach(function(btn) {
      var img = forgotten[btn.getAttribute('data-id')] && btn.getElementsByClassName('symbol')[0];
      if(!img || btn.classList.contains('clone')) { return; }
      if(img.getAttribute('original-src')) { img.src = img.getAttribute('original-src'); }
      img.style.display = '';
    });
  });
}
