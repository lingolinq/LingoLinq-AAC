import { get as emberGet, set as emberSet } from '@ember/object';

// Button Settings keeps a form for a button's levels on the button itself (level_style, hidden_level,
// link_disabled_level, level_json; components/button-settings.js didInsertElement), and Save builds the button's
// levels from that form (utils/edit_manager.js process_for_saving). Painting a level or "Remove level rules" changes
// the levels without touching the form, so Save used to put the old levels back
// (docs/task-management/2026-12-11_level-form-after-button-settings.md). The form now counts only while the
// levels are the ones it was made from, recorded when the dialog closes: an edit made after that wins.

var FORM_KEYS = ['level_style', 'hidden_level', 'link_disabled_level', 'level_json', 'level_form_basis'];

function levels_now(button) {
  var mods = emberGet(button, 'level_modifications');
  return (mods && Object.keys(mods).length > 0) ? JSON.stringify(mods) : 'null';
}

// When Button Settings closes. `button` is what the dialog holds then, which is not a button if it never opened.
export function record_level_form_basis(button) {
  if(!button || !emberGet(button, 'level_style')) { return; }
  emberSet(button, 'level_form_basis', levels_now(button));
}

// For Save. A form with nothing recorded counts, as every form did before this check.
export function level_form_is_current(button) {
  var basis = emberGet(button, 'level_form_basis');
  return basis == null || basis === levels_now(button);
}

// When the button's levels are all removed (clearing the button, "Remove level rules", the paint tool's
// "Clear All Level Settings"): a level chosen in Button Settings goes with them. Clearing inside the dialog records
// the emptied levels as the form's basis when the dialog closes, so the form has to go here.
export function drop_level_form(button) {
  if(!button || !emberGet(button, 'level_style')) { return; }
  FORM_KEYS.forEach(function(key) { emberSet(button, key, undefined); });
}

// The same, for the button with this id in the editor's rows (controller.ordered_buttons). Not through
// find_button, which relabels the button it returns.
export function drop_level_form_by_id(rows, id) {
  (rows || []).forEach(function(row) {
    (row || []).forEach(function(button) {
      if(button && String(emberGet(button, 'id')) === String(id)) { drop_level_form(button); }
    });
  });
}

// When Button Settings opens: a form the levels no longer match is dropped, so the dialog makes it again from them.
export function drop_stale_level_form(button) {
  if(level_form_is_current(button)) { return; }
  drop_level_form(button);
}

// For Save's Basic form: the button gets `attribute` (hidden or link_disabled) back at `level` and at no other level.
// Adding the new level without removing the old one left the button showing from the old, lower level, since the app
// and the server use the lowest level that has the rule (utils/button.js apply_level). The level's other rule stays.
export function set_basic_level(mods, attribute, level) {
  var key = String(level);
  Object.keys(mods).forEach(function(idx) {
    if(idx === key || !(parseInt(idx, 10) > 0) || !mods[idx]) { return; }
    delete mods[idx][attribute];
    if(Object.keys(mods[idx]).length === 0) { delete mods[idx]; }
  });
  mods[key] = mods[key] || {};
  mods[key][attribute] = false;
}
