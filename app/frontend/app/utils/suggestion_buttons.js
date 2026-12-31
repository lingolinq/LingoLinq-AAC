import editManager from './edit_manager';

/* Which suggestion each button was last given. A picture can arrive after its word has been replaced or dropped,
   and must not bring that word back. */
export function offer_suggestion(board, button, suggestion) {
  board._offered_suggestions = board._offered_suggestions || {};
  board._offered_suggestions[String(button.id)] = suggestion;
}
export function still_offered(board, button, suggestion) {
  return (board._offered_suggestions || {})[String(button.id)] === suggestion;
}

/* The lookup had no word for these suggestion buttons. Their labels have gone back to what the board says, so
   the word each one offered before must go too: pressing it would say a word it no longer shows. An answer that
   came after the labels were reset may have written its own, so those are put back here as well. */
export function forget_suggestions(board, buttons) {
  var lookups = board.get('suggestion_lookups') || {};
  var forgotten = {};
  buttons.forEach(function(button) {
    var id = String(button.id);
    if(board._offered_suggestions) { delete board._offered_suggestions[id]; }
    if(!lookups[id]) { return; }
    forgotten[id] = { word: lookups[id].word, label: button.original_label || button.label || '' };
    delete lookups[id];
  });
  if(!Object.keys(forgotten).length) { return; }
  var ctrl = editManager.controller;
  if(ctrl && ctrl.get && ctrl.get('is_board_detail')) {
    restore_board_detail_buttons(ctrl, forgotten);
  } else {
    restore_classic_buttons(board, forgotten);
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

// The classic view had the word and picture written into the page itself (update_suggestion_button in models/board.js).
function restore_classic_buttons(board, forgotten) {
  Array.from(document.getElementsByClassName('board')).forEach(function(elem) {
    if(elem.getAttribute('data-id') !== board.get('id')) { return; }
    Array.from(elem.getElementsByClassName('button')).forEach(function(btn) {
      var was = forgotten[btn.getAttribute('data-id')];
      if(!was || btn.classList.contains('clone')) { return; }
      var label = btn.getElementsByClassName('button-label')[0];
      if(label && label.tagName !== 'INPUT') { label.innerText = was.label; }
      var img = btn.getElementsByClassName('symbol')[0];
      if(!img) { return; }
      if(img.getAttribute('original-src')) { img.src = img.getAttribute('original-src'); }
      img.style.display = '';
    });
  });
}
