import { get as emberGet, set as emberSet } from '@ember/object';

// One undo step for a whole visit to Button Settings. The dialog writes to the button on the board
// itself and calls change_button afterwards, so an undo copy taken then already holds the change
// (docs/task-management/2026-12-11_button-settings-undo.md). A visit keeps the copy taken when the
// dialog opened and gives that to the undo history instead.

function place_of(rows, id) {
  for(var row = 0; row < (rows || []).length; row++) {
    for(var col = 0; col < (rows[row] || []).length; col++) {
      var button = rows[row][col];
      if(button && String(emberGet(button, 'id')) === String(id)) { return { row: row, col: col, button: button }; }
    }
  }
  return null;
}

// The button as it would be saved, to see whether a visit changed it. Empty values are all alike.
function saved_values(manager, id) {
  var place = place_of(emberGet(manager.controller, 'ordered_buttons'), id);
  if(!place) { return null; }
  try {
    return JSON.stringify(manager.Button.attributes.map(function(key) { return emberGet(place.button, key) || null; }));
  } catch(e) {
    return Math.random(); // cannot tell: treat as changed
  }
}

function add_step(manager, visit) {
  visit.pushed = true;
  emberSet(manager, 'history', (emberGet(manager, 'history') || []).concat([visit.state]));
}

// The board as it is now, with only the dialog's button as it was when the dialog opened. Another button's
// picture can arrive while the dialog is open (an upload, or the automatic symbol), and undoing the visit
// must not take that away.
function state_before(manager, visit) {
  var now = manager.clone_state();
  var was = place_of(visit.state, visit.id);
  var is = place_of(now, visit.id);
  if(!was || !is) { return visit.state; }
  now[is.row][is.col] = was.button;
  if(now.board_buttons) {
    var same = function(button) { return button && String(button.id) === String(visit.id); };
    var entry = (visit.state.board_buttons || []).find(same);
    var at = now.board_buttons.findIndex(same);
    if(at >= 0) { now.board_buttons.splice.apply(now.board_buttons, [at, 1].concat(entry ? [entry] : [])); }
  }
  return now;
}

export function begin_dialog_edit(manager, id) {
  if(!manager.controller || !emberGet(manager.controller, 'ordered_buttons')) { return null; }
  manager.dialog_edit = { id: id, controller: manager.controller, state: manager.clone_state(), values: saved_values(manager, id), pushed: false };
  return manager.dialog_edit;
}

// For save_state: true when a visit is open, so it adds no copy of its own. The visit's copy goes in at
// the first change, not at the end, because the history is how leaving the board knows of unsaved work.
export function covers_dialog_edit(manager) {
  var visit = manager.dialog_edit;
  if(!visit || visit.controller !== manager.controller) { return false; }
  if(!visit.pushed) { add_step(manager, visit); }
  return true;
}

export function end_dialog_edit(manager, visit) {
  if(!visit || manager.dialog_edit !== visit) { return; } // cleared with the history, or a newer visit
  manager.dialog_edit = null;
  if(visit.controller !== manager.controller || visit.controller.isDestroyed || visit.controller.isDestroying) { return; }
  if(!visit.pushed && saved_values(manager, visit.id) !== visit.values) {
    emberSet(manager, 'future', []);
    add_step(manager, visit);
  }
  if(visit.pushed) {
    var before = state_before(manager, visit);
    emberSet(manager, 'history', emberGet(manager, 'history').map(function(state) { return state === visit.state ? before : state; }));
  }
  manager.clear_text_edit(); // the next edit to this button is its own step
}
