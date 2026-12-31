import capabilities from './capabilities';
import { find_limits } from './board_download';
import { server_replies } from './sync_transport';

// A sync's board request waits while the board is still downloading (#1212;
// docs/task-management/2026-12-19_sync-stall-timeouts.md, "Design v9").
//
// The adapter answers a person's request within find_limits.caller_ms (15 s) while a long download goes on. The sync
// counted that answer as a failed try, so on a slow link boards ran out of retries while they were still arriving. A
// request the sync makes carries one of these objects (adapterOptions.sync_board), and the adapter
// (utils/persistence.js DSExtend findRecord) looks at it each time the 15 s pass: it goes on waiting for the download
// it already has, or answers "timeout" as before. One request to Ember Data covers the whole download: asking again
// would be a new first fetch each time, and Ember Data unloads the record when a first fetch fails, even a board the
// person has opened meanwhile.
//
// `stopped()`: the request's sync was cancelled, replaced or signed out. `until`: when to stop waiting (ms).
// Set by the adapter: `downloading`; `from_device` when the server could not be reached and the answer is the device's
// copy; `kept_edit` when the server answered but the device's copy holds an edit not sent yet.
export function sync_request(until, stopped) {
  var downloading = false;
  var not_seen = false; // a download that busy() has not reported yet
  var req = {
    get downloading() { return downloading; },
    set downloading(value) { downloading = value; not_seen = not_seen || value; },
    failure: null, // see keep_opened_board
    from_device: false,
    kept_edit: false,
    keep_waiting: function() { return !stopped() && server_replies() && (new Date()).getTime() < until; }, // no long wait on a connection with nothing behind it (utils/sync_transport.js)
    // For the sync's own step limit (services/persistence.js time_promise), which covers the device reads before and
    // after the download, not the download. True once more after it ends, so the last read gets a full limit too.
    busy: function() {
      var res = downloading || not_seen;
      not_seen = downloading;
      return res;
    }
  };
  return req;
}

// How long one lookup may wait. A download ends by its own clocks within board_transport_ms. In the iOS app a dead
// download shows no sign before that ceiling (utils/sync_transport.js), so a lookup there gives up sooner and the
// walk's retries join the download if it is still running.
export function wait_limit_ms() {
  return capabilities.ios_app ? find_limits.ios_wait_ms : find_limits.board_transport_ms;
}

// Ember Data unloads a record when its first download fails, even if a page put the board in the store and has it open
// by then. A sync's first download can fail minutes after it began, so for such a board the adapter answers with
// nothing new (only the id, which changes no field) and keeps the failure on the request, for board_lookup to report.
// `request.first`: the board was not in the store when the request was made; other failures do not unload it.
export function keep_opened_board(store, model_name, id, request, resolve, reject) {
  return function(err) {
    if(!(request.first && model_name === 'board' && store.peekRecord('board', id))) { return reject(err); }
    request.failure = err;
    resolve({ board: { id: id } });
  };
}

// The walk's limit for a whole lookup: the wait, plus the device reads around it, each of which has its own limit.
// Only a lookup stuck in some other way reaches it.
export function lookup_limit_ms() {
  return wait_limit_ms() + 150000;
}

// Whether two walk entries name the same board. An entry may have no key, and two missing keys are not a match.
export function same_board(a, b) {
  return !!((a.id && a.id == b.id) || (a.key && a.key == b.key));
}
