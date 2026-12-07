import RSVP from 'rsvp';

/* Entering a top board waits for its whole set (stage C, requirement 1 in
   docs/task-management/2026-12-04_basic-save-board-cache.md): routes/user/board-detail.js and routes/user/board-alt.js
   hold their model until the set under the board is cached, so the one loading message shows once and every folder
   tap after it is served from the cache. Moving from board to board does not wait. */

// Board pages: Modern (user.board-detail.*), Basic (user.board-alt.*) and the legacy board page (board.*).
var BOARD_ROUTE = /^(user\.board-detail|user\.board-alt|board)(\.|$)/;

// How long an entry may wait. A set on production is about 1.35 MB of board data (61 boards, Quick Core 60); past
// this the board shows and the rest keeps loading in the background, so a slow connection or an oversized set never
// keeps a communicator on the loading page.
export var SET_ENTRY_BUDGET_MS = 8000;

// A fresh load, or arriving from a page that is not a board, enters a set; a hop between board pages does not.
export function is_set_entry(transition) {
  var from = transition && transition.from;
  if (!from || !from.name) { return true; }
  return !BOARD_ROUTE.test(from.name);
}

// Resolves { complete } once the set under `key` is cached, or { complete: false, timed_out: true } when the budget
// runs out first (the loading carries on). Never rejects.
export function wait_for_set(cache, key, opts) {
  var budget = (opts && opts.budget_ms) || SET_ENTRY_BUDGET_MS;
  return new RSVP.Promise(function(resolve) {
    var timer = setTimeout(function() {
      timer = null;
      // A route entry that ran out of time: a re-entry while this loading runs does not wait again (F4). The sign-in home
      // set's own wait does not count, so the first entry after sign-in keeps its one wait.
      if (!(opts && opts.home_set) && typeof cache.note_entry_timeout === 'function') { cache.note_entry_timeout(key); }
      resolve({ complete: false, timed_out: true });
    }, budget);
    var done = function(res) {
      if (timer) { clearTimeout(timer); timer = null; }
      resolve(res || { complete: false });
    };
    RSVP.resolve(cache.load_set(key, { budget_ms: budget })).then(done, function() { done({ complete: false }); });
  });
}

/* A Basic Speak Mode tap reloads the board from the server after drawing it (routes/user/board-alt/index.js,
   boardRevocation.reload_from_server). Not needed when the cache holds a usable copy (stage B: fresh, or confirmed by
   the server's revisions) with the same current_revision as the record: the server's copy is the same. Editing keeps
   the reload, and so does any doubt (no copy, no revision, a different one). */
export function cached_and_current(cache, record, speak_mode) {
  if (!speak_mode || !record || typeof record.get !== 'function') { return false; }
  var rev = record.get('current_revision');
  var raw = rev && cache.get(record.get('key'));
  return !!(raw && raw.current_revision === rev);
}

// Whether Basic reloads the board from the server after drawing it: always when the record lacks data Basic needs
// (routes/user/board-alt/index.js insufficient_data), otherwise unless cached_and_current says the server's copy is
// the one already drawn.
export function server_reload_needed(cache, record, speak_mode, insufficient_data) {
  return !!insufficient_data || !cached_and_current(cache, record, speak_mode);
}
