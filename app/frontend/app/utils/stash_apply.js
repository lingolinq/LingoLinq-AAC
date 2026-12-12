// Applying a stashed button puts exactly that button in the chosen cell. A stash is `raw()` (utils/button.js), which
// holds only the values the stashed button had, and `change_button` (utils/edit_manager.js) changes only the keys it
// is given, so the cell used to keep whatever the stash lacked: its old levels, vocalization, sound or picture
// (docs/task-management/2026-12-11_level-form-after-button-settings.md).
export function stash_options(attributes, raw) {
  var options = {};
  attributes.forEach(function(key) { options[key] = null; });
  options.label = '';
  // change_button drops the shown picture or sound only when told so (image: null / sound: null).
  if(!raw.image_id) { options.image = null; }
  if(!raw.sound_id) { options.sound = null; }
  return Object.assign(options, raw);
}
