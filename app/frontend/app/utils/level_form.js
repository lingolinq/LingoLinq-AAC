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

// When Button Settings opens: a form the levels no longer match is dropped, so the dialog makes it again from them.
export function drop_stale_level_form(button) {
  if(!emberGet(button, 'level_style') || level_form_is_current(button)) { return; }
  FORM_KEYS.forEach(function(key) { emberSet(button, key, undefined); });
}
