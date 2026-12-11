import { get as emberGet } from '@ember/object';
import i18n from './i18n';
import { same_person } from './backend_user_id';

/* WHICH PROTECTED SYMBOL LIBRARIES A USER MAY USE (docs/task-management/2026-12-07_lessonpix-own-account.md).
 *
 * The server allows LessonPix to a user who connected their own LessonPix account or has extras, and PCS and
 * SymbolStix only with extras (User#enabled_protected_sources, app/models/user.rb; Board#swap_images,
 * app/models/board.rb). It reports that list on the user JSON as `enabled_protected_sources`
 * (lib/json_api/user.rb): on the user's own record, a supervisor's full view of a supervisee, and supervisee and
 * org roster rows. A record without it (cached before the field existed, or left out because it could not be
 * computed) falls back to the extras flags, the rule every check used before. Users arrive as Ember Data records
 * and as plain rows, so every read goes through emberGet. */

var PROTECTED = ['lessonpix', 'pcs', 'symbolstix'];
// Libraries under the same licence as a protected one.
var LICENCE_OF = { pcs_hc: 'pcs' };

export function protected_libraries_for(user) {
  if (!user) { return []; }
  var listed = emberGet(user, 'enabled_protected_sources');
  if (Array.isArray(listed)) {
    return PROTECTED.filter(function(lib) { return listed.indexOf(lib) !== -1; });
  }
  if (emberGet(user, 'extras_enabled') || emberGet(user, 'subscription.extras_enabled')) {
    return PROTECTED.slice();
  }
  return [];
}

export function can_use_symbol_library(user, library) {
  var lib = LICENCE_OF[library] || library;
  if (PROTECTED.indexOf(lib) === -1) { return true; }
  return protected_libraries_for(user).indexOf(lib) !== -1;
}

export function usable_symbol_library(user, library) {
  if (!library) { return 'original'; }
  return can_use_symbol_library(user, library) ? library : 'original';
}

/* Whether `library` is one of the protected libraries, by its exact name. A home-board copy keeps these only with
 * purchased premium symbols (LessonPix also with the person's own LessonPix account): User#home_copy_library,
 * app/models/user.rb. */
export function is_protected_library(library) {
  return PROTECTED.indexOf(library) !== -1;
}

/* Every symbol library with its display name, in the dialogs' order. */
function all_symbol_library_options() {
  return [
    { name: i18n.t('original_symbols', "Default symbols"), id: 'original' },
    { name: i18n.t('use_opensymbols', "Opensymbols.org"), id: 'opensymbols' },
    { name: i18n.t('use_lessonpix', "LessonPix symbol library"), id: 'lessonpix' },
    { name: i18n.t('use_symbolstix', "SymbolStix Symbols"), id: 'symbolstix' },
    { name: i18n.t('use_pcs', "PCS Symbols by Tobii Dynavox"), id: 'pcs' },
    { name: i18n.t('use_twemoji', "Emoji icons (authored by Twitter)"), id: 'twemoji' },
    { name: i18n.t('use_noun-project', "Noun Project black outlines"), id: 'noun-project' },
    { name: i18n.t('use_arasaac', "ARASAAC free symbols"), id: 'arasaac' },
    { name: i18n.t('use_tawasol', "Tawasol"), id: 'tawasol' }
  ];
}

/* The symbol-library choices of the set-as-home, copy-board and eval-status dialogs, in their order. */
export function symbol_library_options(user) {
  return all_symbol_library_options().filter(function(entry) { return can_use_symbol_library(user, entry.id); });
}

/* A library's display name, as those dialogs show it; the id itself when it has none. */
export function symbol_library_label(library) {
  var entry = all_symbol_library_options().find(function(option) { return option.id === library; });
  return entry ? entry.name : library;
}

/* The library a copy can really be made with. The server swaps a single-board copy (keep_links, remove_links:
 * POST /boards/:id/swap_images, app/controllers/api/boards_controller.rb) as the CALLER, and every other copy
 * (User#copy_board_links) as the user the copy is for. */
export function library_for_copy(decision, library, owner, caller) {
  var checked = (decision === 'keep_links' || decision === 'remove_links') ? caller : owner;
  return usable_symbol_library(checked, library);
}

/* After a LessonPix account is connected or removed, the user's record carries a different list: refresh it.
 * The session user goes through app state (which refreshes what the app holds); anyone else's record is
 * reloaded, and the session user is refreshed as well, because a supervisor's dialogs read that user from the
 * session user's own supervisee rows (set-as-home's selected_user reads sessionUser.known_supervisees first). */
export function refresh_after_symbol_access_change(user, appState) {
  if (!user) { return; }
  var me = appState && appState.get && appState.get('sessionUser');
  var refresh_me = function() {
    var res = appState.refresh_session_user();
    if (res && res.then) { res.then(null, function() { }); }
  };
  if (me && appState.refresh_session_user && same_person(user, me, me)) {
    refresh_me();
    return;
  }
  if (user.reload) {
    user.reload().then(null, function() { });
  }
  if (me && appState.refresh_session_user) {
    refresh_me();
  }
}
