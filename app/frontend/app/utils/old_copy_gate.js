import RSVP from 'rsvp';
import i18n from './i18n';
import modal from './modal';
import persistence from './persistence';
import boardDetailCache, { cache_generation } from './board_detail_cache';
import { reload_from_server } from './board_revocation';

/* AN OLD CACHED COPY OPENS FOR SPEAKING ONLY, ON BASIC TOO (review of #1470, /review-pr finding raised to High by its
   adversarial check, docs/task-management/2026-12-04_basic-save-board-cache.md). Boards open from the session cache at any
   age, and in Speak Mode Basic skips its server reload for a fresh or revision-confirmed copy (utils/board_set_entry.js
   cached_and_current). current_revision does not hash the name, description or picture (app/models/board.rb), so such a copy
   can carry old values for the whole session, and a save sends every attribute, which the server applies. Modern refuses
   writes from an old copy (controllers/user/board-detail.js _blocked_on_device_copy, served_stale); this is the same rule for
   the record Basic edits.
   The mark is on the RECORD, set where a page serves a cache copy into the store (mark_copy), because the revisions check can
   drop the cache entry while the old data stays on screen. Only a server answer for that record clears it
   (clear_if_server_answered: `retrieved` is stamped only by a genuine server response). Offline nothing is gated: offline
   editing on Basic saves locally and syncs later, as before. */

// Marks (old true) or clears the record a page has just filled from a cache copy.
export function mark_copy(record, old) {
  if (!record || typeof record.set !== 'function' || record.isDestroyed || record.isDestroying) { return; }
  record.set('served_stale', !!old);
}

// Clears the mark when the record was answered by the server after `started` (a local fallback keeps its older stamp).
export function clear_if_server_answered(record, started) {
  if (!record || typeof record.get !== 'function') { return; }
  if ((record.get('retrieved') || 0) >= started) { mark_copy(record, false); }
}

// For a write: online, a record filled from an old cache copy is refused with the existing message while its latest version
// is fetched; the next try goes through. Returns true when refused.
export function blocks_old_copy(record, opts) {
  if (!record || typeof record.get !== 'function' || !record.get('served_stale')) { return false; }
  if (!persistence.get('online')) { return false; }
  modal.warning(i18n.t('board_action_updating', "Getting the latest version of this board. Try again in a moment."));
  refresh_copy(record, opts);
  return true;
}

// Entering edit mode on the Basic board page (every Basic edit entry ends in app-state toggle_mode). Leaving edit mode, other
// pages (Modern has its own gate) and forced mode changes are never refused. Checked before toggle_mode clears the sentence.
export function blocks_basic_edit(appState, mode, opts) {
  if (mode !== 'edit' || (opts && opts.force) || !appState || typeof appState.get !== 'function') { return false; }
  var route = appState.get('router.currentRouteName') || appState.get('current_route') || '';
  if (route !== 'user.board-alt.index') { return false; }
  var stashes = appState.get('stashes') || appState.stashes;
  if (stashes && typeof stashes.get === 'function' && stashes.get('current_mode') === 'edit') { return false; }
  var shown = basic_board(appState);
  return blocks_old_copy(shown.record, redraw_board(shown.board, appState));
}

// The Basic board on screen: its board/index controller (which draws the grid) and the record it shows.
export function basic_board(appState) {
  var controller = appState && typeof appState.get === 'function' ? appState.get('controller') : null;
  var board = controller && typeof controller.get === 'function' ? controller.get('board') : null;
  var record = board && typeof board.get === 'function' ? board.get('model') : null;
  return { board: board, record: record };
}

// The refresh's redraw of the Basic board. Never in edit mode: rebuilding the grid discards edits not yet saved, and a
// refused Edit can be followed by edit mode before its refresh settles (offline is not gated).
// In Speak Mode the redraw only renders fast_html and never rebuilds ordered_buttons (utils/edit_manager.js
// process_for_displaying), yet a tap takes the cell from ordered_buttons when it has one (find_button), so an old grid
// would play the old sound and open the old folder. Cleared, find_button builds the cell from the record, as after a
// Speak Mode open (routes/user/board-alt/index.js setupController clears it the same way). Round-3 review F-A.
export function redraw_board(board, appState) {
  return { redraw: function() {
    if (!board || board.isDestroyed || board.isDestroying || typeof board.processButtons !== 'function') { return; }
    if (appState && appState.get('edit_mode')) { return; }
    if (appState && appState.get('speak_mode') && typeof board.set === 'function') { board.set('ordered_buttons', null); }
    board.processButtons(true);
  } };
}

var _refreshing = {};
// Reloads the record the page holds from the server (an address-loaded board is its own record, so a store push by id
// would miss it), writes the server copy to the cache so the next open is fresh, and redraws. One refresh per board at a time.
export function refresh_copy(record, opts) {
  var key = record && typeof record.get === 'function' && record.get('key');
  if (!key || _refreshing[key]) { return RSVP.resolve(); }
  _refreshing[key] = true;
  var started = Date.now();
  var generation = cache_generation(); // a sign-out while this runs: the answer does not go into the next person's cache
  var settle = function(fn) { return RSVP.resolve().then(fn); }; // a synchronous throw (an unloaded record) becomes a rejection, so the lock is released
  return RSVP.allSettled([settle(function() { return reload_from_server(record, true); }), settle(function() { return boardDetailCache.latest_board(key); })]).then(function(results) {
    delete _refreshing[key];
    if (results[0].state === 'fulfilled') { clear_if_server_answered(results[0].value, started); }
    var raw = results[1].state === 'fulfilled' ? boardDetailCache.normalize_board_payload(results[1].value) : null;
    if (raw && (raw.key || raw.id) && generation === cache_generation()) { boardDetailCache.set(JSON.parse(JSON.stringify(raw)), { force: true, root_only: boardDetailCache.is_root_only(key) }); }
    if (opts && typeof opts.redraw === 'function' && !record.get('served_stale')) { opts.redraw(); } // only what the server answered
  });
}

/* Stage E (utils/board_freshness.js watch, started by routes/user/board-alt.js): the Basic board on screen changed on the
   server. The watcher calls this at a quiet moment. It only FETCHES the new version (and writes it to the cache, so the
   next open is current); the record on screen is left exactly as it is until when_quiet runs the apply step, which
   writes the copy into that record, clears its old-copy mark and redraws, in one synchronous step (round-2 review N1).
   Reloading the record when the answer landed changed what the old grid's cells speak (editManager.find_button reads
   the record's buttons), let an edit through the old-copy gate on a grid that was still old, and blanked the prediction
   row mid-sentence (F7). One fetch per board at a time; a failed fetch changes nothing (the next open fetches it). */
var _updating = {};
export function update_on_screen(appState, when_quiet, store) {
  var shown = basic_board(appState);
  var record = shown.record;
  var key = record && typeof record.get === 'function' && record.get('key');
  if (!key || !store || _updating[key]) { return RSVP.resolve(); }
  _updating[key] = true;
  var generation = cache_generation(); // a sign-out while this runs: nothing is written, into the cache or the record
  return RSVP.resolve().then(function() { return boardDetailCache.latest_board(key); }).then(function(data) {
    delete _updating[key];
    var raw = boardDetailCache.normalize_board_payload(data);
    if (!raw || !(raw.key || raw.id) || generation !== cache_generation()) { return; }
    var arrived = Date.now();
    boardDetailCache.set(JSON.parse(JSON.stringify(raw)), { force: true, root_only: boardDetailCache.is_root_only(key) });
    when_quiet(function() {
      if (generation !== cache_generation() || record.isDestroyed || record.isDestroying || basic_board(appState).record !== record) { return; }
      write_server_copy(store, record, raw, arrived);
      mark_copy(record, false); // the server's copy now (utils/old_copy_gate.js mark)
      redraw_board(shown.board, appState).redraw();
    });
  }, function() { delete _updating[key]; });
}

// Writes a server copy of a board into the record that shows it. A record loaded by its address keeps the address as its
// id and the numeric id in _actual_id (serializers/application.js); pushed under the numeric id, the copy would land on
// another record and the one on screen would stay old. So the copy takes the record's own id.
export function write_server_copy(store, record, raw, retrieved) {
  var data = JSON.parse(JSON.stringify(raw));
  var own_id = record.get('id');
  if (String(data.id) !== String(own_id)) {
    if (data.id != null) { data._actual_id = String(data.id); }
    data.id = own_id;
  }
  if (retrieved) { data.retrieved = retrieved; }
  return store.push(store.normalize('board', data));
}
