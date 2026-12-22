import { get as emberGet, set as emberSet } from '@ember/object';

// Button Settings keeps a button's words per language in two places: the `translations` list, which the Language tab
// shows and Save stores (utils/edit_manager.js process_for_saving), and `translations_hash`, which that list's other
// languages are rebuilt from whenever the hash, the label or the speech changes (utils/button.js
// update_translations). The hash is the record: every word the dialog takes in goes into both, so a rebuild keeps it
// (docs/task-management/2026-12-12_language-tab-words.md).

// Writes one value for one language into the button's hash.
export function remember_word(button, code, field, value) {
  var hash = button && emberGet(button, 'translations_hash');
  if(!hash || !code) { return; }
  if(!hash[code]) { emberSet(hash, code, {}); }
  emberSet(hash[code], field, value);
}

// For the Language tab's label and speech inputs (components/button-settings.hbs):
// {{on "input" (this.languageWord locale "label")}}. Sets the shown entry and the hash.
export function language_word_handler(component) {
  return function(entry, field) {
    return function(event) {
      var value = event && event.target ? event.target.value : undefined;
      var button = component.get('model');
      emberSet(entry, field, value);
      remember_word(button, emberGet(entry, 'code'), field, value);
    };
  };
}

// The hash for a visit: the board's saved words, with the button's own hash from earlier visits over them. Every
// language gets a new object: the saved ones are shared with board.translations (models/board.js
// translations_for_button copies only the top level), and the dialog writes into these.
export function translations_at_open(stored, current) {
  var hash = {};
  Object.keys(stored || {}).concat(Object.keys(current || {})).forEach(function(code) {
    hash[code] = Object.assign({}, (stored || {})[code], (current || {})[code]);
  });
  return hash;
}
