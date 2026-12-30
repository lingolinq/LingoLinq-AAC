import RSVP from 'rsvp';

// The user JSON carries at most this many supervisees (lib/json_api/user.rb, supervisees[0, 10]).
export var SUPERVISEE_CAP = 10;
// The server's largest page (lib/json_api/json.rb), and a bound on how many pages one read follows.
var PER_PAGE = 50;
var MAX_PAGES = 100;

// Rows with an id, each id once, in the order given.
function usable_rows(list) {
  var seen = {};
  var res = [];
  (list || []).forEach(function(row) {
    if(row && row.id && !seen[row.id]) {
      seen[row.id] = true;
      res.push(row);
    }
  });
  return res;
}

// One read of a supervisor's whole caseload for a sync (#1606,
// docs/task-management/2026-12-19_supervisor-sync-all-supervisees.md). The record's `supervisees` holds the server's
// first 10 or the full list, depending on writes the sync cannot see (models/user.js refetch; a save puts the 10
// back). A list under 10 is the whole list, since the server cuts only at 10. Otherwise every page of
// GET /users/:id/supervisees is read: the same per-child filter as the user JSON (app/controllers/api/users_controller.rb
// supervisees). `complete` says whether the list may be cut short; board revocation treats a child missing from a
// complete list as removed (utils/board_revocation.js removed_owners), so a page that failed or did not hold a list of
// rows with ids gives the record's list, not complete. `ajax(url, opts)` is persistence.ajax.
export function load_supervisee_snapshot(user, ajax) {
  var record = usable_rows(user && user.get ? user.get('supervisees') : null);
  if(record.length < SUPERVISEE_CAP) {
    return RSVP.resolve({list: record, complete: true});
  }
  var fallback = {list: record, complete: false};
  var rows = [];
  var read = function(url, opts, pages_left) {
    return RSVP.resolve(ajax(url, opts)).then(function(page) {
      var list = page && page.user;
      if(!Array.isArray(list) || list.some(function(row) { return !row || !row.id; })) { return fallback; }
      rows = rows.concat(list);
      var next = page.meta && page.meta.next_url;
      if(!next) { return {list: usable_rows(rows), complete: true}; }
      if(pages_left <= 1) { return fallback; }
      return read(next, {type: 'GET'}, pages_left - 1);
    });
  };
  return RSVP.resolve().then(function() {
    return read('/api/v1/users/' + user.get('id') + '/supervisees', {type: 'GET', data: {per_page: PER_PAGE}}, MAX_PAGES);
  }).then(null, function() {
    return fallback;
  });
}

// The snapshot a root sync uses for step 4 and the revocation decision (services/persistence.js sync, step 4;
// utils/board_revocation.js decision_caseload). Written onto the progress object of the sync that asked, so an answer
// arriving after that sync ended cannot land in a later one. `on_incomplete` is told when the list may be cut short
// (the record held 10 or more and the full list could not be read), so the sync counts it instead of reporting
// "without errors".
export function snapshot_for_sync(progress, user, ajax, on_incomplete) {
  return load_supervisee_snapshot(user, ajax).then(function(snap) {
    if(progress) { progress.supervisee_snapshot = snap; }
    if(!snap.complete && on_incomplete) { on_incomplete(); }
    return snap;
  });
}

// How many supervisee syncs one sync runs at once: the cap the user JSON put on them until #1606, so a caseload of
// 10 or fewer syncs as before. Lower it only with measurements (docs/task-management/2026-12-18_f9-installed-app-reads.md).
export var SUPERVISEE_SYNC_LIMIT = SUPERVISEE_CAP;

// Starts `jobs` (functions returning a promise) at most `limit` at a time, in order, and returns one promise per job,
// settled when its job settles. A job that throws or rejects counts as finished.
export function start_limited(jobs, limit) {
  var waiting = [];
  var running = 0;
  var start_next = function() {
    while(running < limit && waiting.length > 0) {
      var next = waiting.shift();
      running++;
      next();
    }
  };
  var promises = jobs.map(function(job) {
    var defer = RSVP.defer();
    waiting.push(function() {
      var finished = function() { running--; start_next(); };
      var result;
      try { result = RSVP.resolve(job()); } catch(e) { result = RSVP.reject(e); }
      result.then(function(res) { finished(); defer.resolve(res); }, function(err) { finished(); defer.reject(err); });
    });
    return defer.promise;
  });
  start_next();
  return promises;
}
