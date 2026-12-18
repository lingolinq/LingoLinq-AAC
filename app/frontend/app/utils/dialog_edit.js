import { get as emberGet, set as emberSet } from '@ember/object';
import { person_media_pending } from './pending_media';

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

// Fields Save reads that are not Button.attributes: the Language tab's words (utils/button_translations.js) and the
// level form (utils/level_form.js; process_for_saving builds level_modifications from it).
var DIALOG_FIELDS = ['translations_hash', 'level_style', 'hidden_level', 'link_disabled_level', 'level_json'];
// Empty values are all alike inside the words too: closing writes `inflections: null` into every language it built an
// inflections form for, changed or not (components/button-settings.js _runClosing).
export function without_empty(value) {
  if(!value || typeof value !== 'object' || Array.isArray(value)) { return value || null; }
  var kept = {};
  Object.keys(value).sort().forEach(function(key) {
    var inner = without_empty(value[key]);
    if(inner !== null && !(typeof inner === 'object' && !Array.isArray(inner) && Object.keys(inner).length === 0)) { kept[key] = inner; }
  });
  return kept;
}
function dialog_values(manager, id) {
  var place = place_of(emberGet(manager.controller, 'ordered_buttons'), id);
  if(!place) { return null; }
  try {
    return JSON.stringify(DIALOG_FIELDS.map(function(key) { return without_empty(emberGet(place.button, key)); }));
  } catch(e) {
    return Math.random(); // cannot tell: treat as changed
  }
}

function changed(manager, visit) {
  var board = emberGet(manager.controller, 'model');
  return saved_values(manager, visit.id) !== visit.values || dialog_values(manager, visit.id) !== visit.fields ||
    person_media_pending(visit.id, board); // its change_button comes only when it lands (services/content-grabbers.js)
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
  manager.dialog_edit = { id: id, controller: manager.controller, state: manager.clone_state(), values: saved_values(manager, id),
    fields: dialog_values(manager, id), pushed: false };
  return manager.dialog_edit;
}

// Once opening has filled in the words and the level form (components/button-settings.js didInsertElement), so those
// writes are not taken for the person's changes.
export function settle_dialog_edit(manager, visit) {
  if(!visit || manager.dialog_edit !== visit) { return; }
  visit.fields = dialog_values(manager, visit.id);
}

// For the dialog's close action, which copies these values to board.buttons (what Save reads): only those that differ
// from it, so a visit with nothing new makes no undo step and keeps Redo. With no entry to compare, all of them.
export function unsaved_values(manager, id, values) {
  var board = manager.controller && emberGet(manager.controller, 'model');
  var entry = ((board && emberGet(board, 'buttons')) || []).find(function(button) { return button && String(button.id) === String(id); });
  if(!entry) { return values; }
  var result = {};
  Object.keys(values).forEach(function(key) {
    if((emberGet(entry, key) || null) !== (values[key] || null)) { result[key] = values[key]; }
  });
  return result;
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
  if(!visit.pushed && changed(manager, visit)) {
    emberSet(manager, 'future', []);
    add_step(manager, visit);
  }
  if(visit.pushed) {
    var before = state_before(manager, visit);
    emberSet(manager, 'history', emberGet(manager, 'history').map(function(state) { return state === visit.state ? before : state; }));
  }
  manager.clear_text_edit(); // the next edit to this button is its own step
}
