import { get as emberGet, set as emberSet } from '@ember/object';

// One undo step for a whole visit to Button Settings. The dialog writes to the button on the board
// itself and calls change_button afterwards, so an undo copy taken then already holds the change
// (docs/task-management/2026-12-11_button-settings-undo.md). A visit keeps the copy taken when the
// dialog opened and gives that to the undo history instead.

// The buttons as they would be saved, to see whether a visit changed anything. Empty values are all alike.
function saved_values(manager) {
  var rows = emberGet(manager.controller, 'ordered_buttons') || [];
  var keys = ['id'].concat(manager.Button.attributes);
  try {
    return JSON.stringify(rows.map(function(row) {
      return (row || []).map(function(button) {
        return keys.map(function(key) { return (button && emberGet(button, key)) || null; });
      });
    }));
  } catch(e) {
    return Math.random(); // cannot tell: treat as changed
  }
}

function add_step(manager, visit) {
  visit.pushed = true;
  emberSet(manager, 'history', (emberGet(manager, 'history') || []).concat([visit.state]));
}

export function begin_dialog_edit(manager) {
  if(!manager.controller || !emberGet(manager.controller, 'ordered_buttons')) { return null; }
  manager.dialog_edit = { controller: manager.controller, state: manager.clone_state(), values: saved_values(manager), pushed: false };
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
  if(!visit.pushed && saved_values(manager) !== visit.values) {
    emberSet(manager, 'future', []);
    add_step(manager, visit);
  }
  manager.clear_text_edit(); // the next edit to this button is its own step
}
