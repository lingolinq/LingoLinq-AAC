// Applying a stashed button puts exactly that button in the chosen cell. A stash is `raw()` (utils/button.js), which
// holds only the values the stashed button had, and `change_button` (utils/edit_manager.js) changes only the keys it
// is given, so the cell used to keep whatever the stash lacked: its old levels, vocalization, sound or picture
// (docs/task-management/2026-12-11_level-form-after-button-settings.md).
//
// Besides Button.attributes, the cell's own copies are emptied too:
// - the picture and sound it shows (findContentLocally in utils/button.js skips loading while a local URL is set);
//   these come first, so they are empty before image_id and sound_id change;
// - its "add to sentence" flags, which Save reads and update_add_vocalization never resets to empty;
// - its words in other languages and its painted part of speech, which Save also stores.
var SHOWN_KEYS = ['image_url', 'local_image_url', 'local_sound_url'];
var CELL_KEYS = ['prevent_adding_to_vocalization', 'force_add_to_vocalization', 'translations', 'translations_hash',
  'painted_part_of_speech', 'suggested_part_of_speech'];

export function stash_options(attributes, raw) {
  var options = {};
  SHOWN_KEYS.concat(attributes, CELL_KEYS).forEach(function(key) { options[key] = null; });
  options.label = '';
  // change_button drops the shown picture or sound only when told so (image: null / sound: null).
  if(!raw.image_id) { options.image = null; }
  if(!raw.sound_id) { options.sound = null; }
  return Object.assign(options, raw);
}
