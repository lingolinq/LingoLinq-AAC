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

// How Button Settings shows a button's level rule when it opens (components/button-settings.js didInsertElement):
// 'none', 'advanced' (anything the Basic form cannot show), or 'basic' with the level the button appears from
// (hidden_level) and the level its link works from (link_disabled_level). For each rule a Basic form shows, the rule
// holds only `pre[rule]` (true, or absent) and `<level>[rule] = false`; anything else makes the form Advanced. Save asks
// the same question (utils/edit_manager.js apply_level_form), so a cleared level removes only what the form showed.
export function level_form_for(mods) {
  if(!mods || Object.keys(mods).length == 0) { return {style: 'none'}; }
  var hidden_level = null, link_disabled_level = null;
  var advanced = false;
  var strip = function(list) { return (list || []).filter(function(k) { return k != 'hidden' && k != 'link_disabled'; }); };
  for(var idx in mods) {
    var extra_keys;
    if(idx == 'pre') {
      extra_keys = strip(Object.keys(mods[idx]).sort());
      if(extra_keys.length > 0) {
        advanced = true;
      } else if(mods[idx]['hidden'] != undefined && mods[idx]['hidden'] != true) {
        advanced = true;
      } else if(mods[idx]['link_disabled'] != undefined && mods[idx]['link_disabled'] != true) {
        advanced = true;
      }
    } else if(parseInt(idx, 10) > 0) {
      extra_keys = strip(Object.keys(mods[idx]).sort());
      if(extra_keys.length > 0) {
        advanced = true;
      } else if(mods[idx]['hidden'] != undefined && (hidden_level || mods[idx]['hidden'] !== false)) {
        advanced = true;
      } else if(mods[idx]['link_disabled'] != undefined && (link_disabled_level || mods[idx]['link_disabled'] !== false)) {
        advanced = true;
      } else {
        // Both rules can start at one level, and both dropdowns then show it (Traci, 2026-12-18).
        if(mods[idx]['hidden'] === false) { hidden_level = parseInt(idx, 10); }
        if(mods[idx]['link_disabled'] === false) { link_disabled_level = parseInt(idx, 10); }
      }
    }
  }
  if(advanced) { return {style: 'advanced'}; }
  if(hidden_level || link_disabled_level) { return {style: 'basic', hidden_level: hidden_level, link_disabled_level: link_disabled_level}; }
  return {style: 'none'};
}

// For Save's Basic form: the rules (hidden, link_disabled) whose level the form showed and the person cleared to "[  ]"
// (Traci, 2026-12-17 and 2026-12-18). Only while the form is current (level_form_is_current), so the levels are the
// ones the form showed.
export function cleared_basic_rules(button) {
  if(emberGet(button, 'level_style') != 'basic') { return []; }
  var shown = level_form_for(emberGet(button, 'level_modifications'));
  if(shown.style != 'basic') { return []; }
  return ['hidden', 'link_disabled'].filter(function(rule) {
    return shown[rule + '_level'] && !emberGet(button, rule + '_level');
  });
}

// Removes `rule` (hidden or link_disabled) from before every level and from every level, as level_form_for showed it.
// The level's other rule stays; a level left with no rules goes. The person's override stays.
export function remove_basic_rule(mods, rule) {
  Object.keys(mods).forEach(function(idx) {
    if(!(idx === 'pre' || parseInt(idx, 10) > 0) || !mods[idx]) { return; }
    delete mods[idx][rule];
    if(Object.keys(mods[idx]).length === 0) { delete mods[idx]; }
  });
}

// Which of hidden and link_disabled the rule sets before every level or at a level (not the person's override).
export function level_rule_keys(mods) {
  return ['hidden', 'link_disabled'].filter(function(rule) {
    return Object.keys(mods || {}).some(function(idx) {
      return (idx === 'pre' || parseInt(idx, 10) > 0) && mods[idx] && mods[idx][rule] !== undefined;
    });
  });
}
