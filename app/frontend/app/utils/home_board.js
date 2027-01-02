import RSVP from 'rsvp';
import i18n from './i18n';
import persistence from './persistence';
import { owner_gone } from './live_service';
import backend_user_id from './backend_user_id';
import { buildWaiter } from '@ember/test-waiters';

/* Setting a user's home board, CONFIRMED against what the server stored.
 *
 * A 200 on the user PUT does not mean the home board was accepted. The server
 * validates the reference and can store nothing at all, twice over
 * (app/models/user.rb#process_home_board):
 *
 *   - the referenced board no longer exists -> it DELETES the preference and
 *     returns true (~line 2921), so the response is a clean 200;
 *   - the board exists but is neither viewable by the user nor shareable by the
 *     updater -> no branch assigns it, and the write is skipped just as quietly.
 *
 * Both were reported as success by every caller, which is how a supporter could
 * watch the flow finish, land on the boards page, and find no home board set.
 *
 * The response carries the truth: lib/json_api/user.rb writes the authoritative
 * `preferences.home_board` into the payload, `preferences` is an `attr('raw')`
 * on the user model, and the adapter applies the server payload to the record on
 * save (utils/persistence.js#updateRecord -> `_super`). So the check is simply
 * to read the value back off the saved record.
 *
 * Rejects with `{error: 'home_board_not_saved'}` so callers surface a failure
 * instead of a false success. */
export function saveHomeBoard(user, board, locale, options) {
  if(!user || !user.save || !board || !board.get) {
    return RSVP.reject({error: 'home_board_not_saved', reason: 'missing user or board'});
  }
  options = options || {};
  var expected_id = board.get('id');
  var expected_key = board.get('key');
  var prefs = {
    id: expected_id,
    key: expected_key
  };
  /* Only sent when the caller has one. An explicit `locale: undefined` would
     change the payload for callers that never set it (edit_manager's copy
     flows), and this function is meant to be adoptable without altering what
     the server receives. Same for `level`, which the board-copy flows carry and
     the picker flows do not; the 0 < level < 10 bound is the copy flow's own. */
  if(locale) { prefs.locale = locale; }
  if(options.level && options.level > 0 && options.level < 10) { prefs.level = options.level; }
  var expected = {id: expected_id, key: expected_key};
  var before = user.get('preferences.home_board') || null;
  var waits = options.retry_waits || RETRY_WAITS;
  var budget = (options.retry_budget_ms === undefined) ? RETRY_BUDGET_MS : options.retry_budget_ms;
  var started = Date.now();

  function attempt() {
    user.set('preferences.home_board', prefs);
    return user.save().then(function(saved) {
      var record = saved && saved.get ? saved : user;
      var stored = record.get('preferences.home_board');
      /* id OR key: the server re-serializes from its own record, so either
         matching proves it kept OUR board rather than dropping the write. */
      if(same_board(stored, expected)) {
        return record;
      }
      return RSVP.reject({
        error: 'home_board_not_saved',
        expected_id: expected_id,
        expected_key: expected_key,
        stored: stored || null
      });
    });
  }
  /* What the server holds now: {state: 'ours' | 'before' | 'other', board}. Read from the answer itself and never
     pushed into the store: the session record's id is 'self' (serializers/application.js normalizeResponse pins it
     only for findRecord and updateRecord), so a push of this answer, which carries the real id, would land on a second
     record and leave this one holding the board that failed. The request names the real account
     (utils/backend_user_id.js) and is one try with its own limit: `attempt: 3` stops utils/extras.js resending it, and
     the limit is fixed, since 0 would become 45 s in utils/persistence.js#ajax. Not user.reload(): the adapter's
     findRecord arms a 15 s timer for every read (services/persistence.js findRecord). */
  function server_state() {
    var url = '/api/v1/users/' + encodeURIComponent(backend_user_id(user));
    return persistence.ajax(url, {type: 'GET', timeout: READ_LIMIT_MS, attempt: 3}).then(function(data) {
      if(!data || !data.user || owner_gone(user)) { return RSVP.reject({error: 'user not read'}); }
      var stored = (data.user.preferences && data.user.preferences.home_board) || null;
      if(holds_ours(stored)) { return {state: 'ours', board: stored}; }
      if((!stored && !before) || same_board(stored, before)) { return {state: 'before', board: stored}; }
      return {state: 'other', board: stored};
    });
  }
  /* The server holds this call's pick: the same board, and the language and level this call sent, which
     process_home_board (app/models/user.rb) stores as sent. The board alone cannot tell when the pick is the board
     that is already home in another language or level. */
  function holds_ours(stored) {
    return same_board(stored, expected) && (!prefs.locale || stored.locale === prefs.locale) && (!prefs.level || stored.level === prefs.level);
  }
  /* Still this call's pick in memory, or what a reload puts there (the copy flow's user.reload() in
     utils/edit_manager.js): the board it started from while the save is not stored, or this pick once it is. Anything
     else is a newer pick: leave it alone. A newer pick of the earlier board itself looks like the first kind of reload,
     and is not caught (docs/task-management/2026-12-19_home-board-save-retry.md, R2). */
  function still_ours() {
    var current = user.get('preferences.home_board') || null;
    return current === prefs || (!current && !before) || same_board(current, before) || holds_ours(current);
  }
  function put_back() {
    if(!owner_gone(user) && user.get('preferences.home_board') === prefs) { user.set('preferences.home_board', before); }
  }
  /* Memory shows the board the server holds, unless a newer pick has been made meanwhile. On a success too: a reload
     can have put the earlier board back in memory, and the next save of the user would send it to the server. */
  function settle(found) {
    if(owner_gone(user) || !still_ours()) { return; }
    user.set('preferences.home_board', found.board);
  }
  /* The read failed. After an error answer the server most likely stored nothing, so the earlier board goes back; after
     no answer at all it is unknown, so memory is left as it was rather than set to a board the server may not hold. */
  function unknown(err) {
    if(err.fakeXHR.status !== 0) { put_back(); }
    return RSVP.reject(err);
  }
  /* No more tries: show what the server has (a 500 can come after the save was stored). */
  function give_up(err) {
    if(owner_gone(user) || !still_ours()) { return RSVP.reject(err); }
    if(!is_online()) { return unknown(err); }
    return server_state().then(function(found) {
      settle(found);
      return found.state === 'ours' ? user : RSVP.reject(err);
    }, function() {
      return unknown(err);
    });
  }
  /* Before every retry save: not after the record is torn down (a sign-out unloads the store, services/session.js,
     and the save would go to /users/self, which after the next sign-in is someone else), not over a newer pick, and
     not offline, where a save is queued for the next sync and reported as done (services/persistence.js#updateRecord). */
  function retry(err, tries, found) {
    if(owner_gone(user) || !still_ours()) { return RSVP.reject(err); }
    if(!is_online()) { put_back(); return RSVP.reject(err); }
    // No save starts once the budget is spent. The read just made shows what the server has; without one, see unknown().
    if((Date.now() - started) >= budget) { if(!found) { return unknown(err); } settle(found); return RSVP.reject(err); }
    return attempt().then(null, function(e) { return after_failure(e, tries + 1); });
  }
  function after_failure(err, tries) {
    // A 200 the server did not keep, or anything that is not a request failure: rejected as before.
    if(!err || !err.fakeXHR) { return RSVP.reject(err); }
    if(!retryable(err) || tries > waits.length || (Date.now() - started) >= budget) { return give_up(err); }
    return pause(waits[tries - 1]).then(function() {
      if(owner_gone(user) || !still_ours()) { return RSVP.reject(err); }
      if(!is_online()) { put_back(); return RSVP.reject(err); }
      return server_state().then(function(found) {
        if(found.state === 'ours') { settle(found); return user; }
        if(found.state === 'other') { settle(found); return RSVP.reject(err); }
        return retry(err, tries, found);
      }, function() {
        return retry(err, tries);
      });
    });
  }
  return attempt().then(null, function(err) { return after_failure(err, 1); });
}

/* A home board save that fails while online (a 5xx, or a 429 when no server instance is free) is tried again: up to
 * two more times, pausing 1 s then 3 s, and no save starts once 20 s have passed (a single try can take 36 s: a 20 s client
 * timeout, utils/extras.js's one resend, then Rack::Timeout's 16 s). Before each retry the server is read (one try,
 * 8 s at most), so a save that the server stored before failing is not sent twice, and a board picked elsewhere is not
 * overwritten. No answer at all is not retried here: utils/extras.js already resends it once, and a second layer would
 * multiply requests. Docs: docs/task-management/2026-12-19_home-board-save-retry.md. */
var RETRY_WAITS = [1000, 3000];
var RETRY_BUDGET_MS = 20000;
var READ_LIMIT_MS = 8000;
var retry_waiter = buildWaiter('home-board:retry-pause');

function same_board(a, b) {
  return !!(a && b && ((a.id && a.id === b.id) || (a.key && a.key === b.key)));
}
function retryable(err) {
  var status = err && err.fakeXHR && err.fakeXHR.status;
  return status === 429 || (status >= 500 && status < 600);
}
function is_online() {
  return !!(persistence && persistence.get && persistence.get('online'));
}
// The waiter lets a test's settled() wait out the pause.
function pause(ms) {
  var token = retry_waiter.beginAsync();
  return new RSVP.Promise(function(resolve) {
    setTimeout(function() { retry_waiter.endAsync(token); resolve(); }, ms);
  });
}

/* What a person is told once a board has become their home board (#1034).
 *
 * The earlier message said the board was "saved for offline use". Nothing had been saved: the step before it only
 * loads the board's pictures into the browser's memory (utils/board_preview_warmer.js#preload_board_images, which
 * always resolves), and a board is on the device only after a sync has saved it. So the message says what is
 * true, and the caller starts that sync (sync_after_home_change). */
export function home_board_set_message() {
  return i18n.t('home_board_set_kept_after_sync', "This is now your home board. It will be kept on this device for offline use after the next sync.");
}

/* Starts the sync that saves a newly chosen home board on the device, when one can run now: online, with
 * automatic syncing on (the same condition as the other home-board flows, for example
 * controllers/board-picker.js#_afterHomeBoardAssigned). A failed or refused sync is the sync's own business
 * (its status and notices report it); it never fails the home-board change. Always resolves. */
export function sync_after_home_change(persistence) {
  if(!persistence || !persistence.get || !persistence.get('online') || !persistence.get('auto_sync')) { return RSVP.resolve(false); }
  // Never into a database that is not the signed-in person's (an in-app sign-out and sign-in while the home board was
  // saving), as check_for_needs_sync refuses (services/persistence.js local_db_is_current_user).
  if(typeof persistence.local_db_is_current_user === 'function' && !persistence.local_db_is_current_user()) { return RSVP.resolve(false); }
  return RSVP.resolve(persistence.sync('self', null, null, 'home_board_changed')).then(function() { return true; }, function() { return true; });
}

export default saveHomeBoard;
