// A sync's result waits for the device writes it queued (issue #1341,
// docs/task-management/2026-11-29_sync-success-after-writes.md).
//
// The Ember Data adapter saves every record it fetches through persistence.store_eventually: a queue written one
// record every 200 ms (next_eventual_store, in both copies: utils/persistence.js, the one the adapter calls, and
// services/persistence.js). A sync that reported its result when its board walk ended said "succeeded" while boards
// were still queued, and closing the app then lost them. The sync now drains the queues first: it writes what is
// queued one record at a time, each after the previous one settled, without the 200 ms gap, until nothing is queued
// or being written, or the time limit passes, or the sync is cancelled.
//
// A queue owner is an object with `eventual_store` (the queue: [store, obj, key, eventually] entries) and `store`.
// The 200 ms ticker keeps running alongside; both take entries off the front of the same array, so no entry is
// written twice.
import RSVP from 'rsvp';
import { confirmed_statuses } from './sync_rollup';

// How long a sync waits for its queued writes. The worst seen at the 200 ms pace was 15 s for a 34-board account.
export var SYNC_WRITES_MS = 30000;

var owners = [];

// Called once by utils/persistence.js for its module-local instance; the service passes itself to eventual_owners.
export function register_eventual_owner(owner) {
  if(owner && owners.indexOf(owner) === -1) { owners.push(owner); }
}

// Every queue owner, with `extra` (the caller) first when it is not registered.
export function eventual_owners(extra) {
  var list = owners.slice();
  if(extra && list.indexOf(extra) === -1) { list.unshift(extra); }
  return list;
}

// next_eventual_store hands each write it starts to this, so a write taken off the queue still counts until it
// settles. Returns the write.
export function track_eventual_write(owner, write) {
  if(!owner || !write || typeof write.then !== 'function') { return write; }
  owner.eventual_writes = owner.eventual_writes || [];
  owner.eventual_writes.push(write);
  var done = function() {
    var idx = (owner.eventual_writes || []).indexOf(write);
    if(idx !== -1) { owner.eventual_writes.splice(idx, 1); }
  };
  write.then(done, done);
  return write;
}

function queued(owner) { return (owner && owner.eventual_store && owner.eventual_store.length) || 0; }
function in_flight(owner) { return (owner && owner.eventual_writes) || []; }

// Whether anything is queued or still being written.
export function writes_pending(list) {
  return (list || []).some(function(o) { return queued(o) > 0 || in_flight(o).length > 0; });
}

// Drains the queues of `list`. `opts.limit_ms` is the time limit (SYNC_WRITES_MS when not given), an idle limit: it
// restarts each time a write settles, so a long healthy backlog (100+ boards on a slow tablet) is waited for, and only a
// stretch with no write landing ends the wait (review of #1450). Returns
// { promise, stop }: the promise resolves (never rejects) with { result: 'drained' | 'timed_out' | 'stopped' };
// stop() ends the wait at once ('stopped', for Cancel). Nothing queued or in flight resolves 'drained' with no timer.
//
// At the time limit, the writes still in flight are abandoned: no longer counted, so a write the device never answers
// holds this one sync for the limit, not every later sync too (the later sync's own downloads are queued afresh). A
// stopped wait keeps counting them: Cancel can come at any moment, the writes have not had a full limit, and the next
// sync's own limit still bounds them.
export function drain_eventual_stores(list, opts) {
  opts = opts || {};
  var finished = false;
  var timer = null;
  var finish = null;
  var promise = new RSVP.Promise(function(resolve) {
    finish = function(result) {
      if(finished) { return; }
      finished = true;
      if(timer) { clearTimeout(timer); timer = null; }
      if(result === 'timed_out') { (list || []).forEach(function(o) { if(o) { o.eventual_writes = []; } }); }
      resolve({ result: result });
    };
  });
  var arm = function() {
    if(finished) { return; }
    if(timer) { clearTimeout(timer); }
    timer = setTimeout(function() { finish('timed_out'); }, opts.limit_ms || SYNC_WRITES_MS);
  };
  var watched = [];
  var watch = function(write) { // a write that settles, ours or the 200 ms ticker's, restarts the limit
    if(watched.indexOf(write) !== -1) { return; }
    watched.push(write);
    RSVP.resolve(write).then(arm, arm);
  };
  var step = function() {
    if(finished) { return; }
    var owner = (list || []).find(function(o) { return queued(o) > 0; });
    if(owner) {
      var args = owner.eventual_store.shift();
      var write;
      try { write = owner.store.apply(owner, args); } catch(e) { write = RSVP.resolve(); }
      track_eventual_write(owner, write);
      watch(write);
      RSVP.resolve(write).then(step, step);
      return;
    }
    var writing = [];
    (list || []).forEach(function(o) { writing = writing.concat(in_flight(o)); });
    if(writing.length > 0) {
      writing.forEach(watch);
      RSVP.allSettled(writing).then(step, step);
      return;
    }
    finish('drained');
  };
  if(!writes_pending(list)) {
    finish('drained');
  } else {
    arm();
    step();
  }
  return { promise: promise, stop: function() { finish('stopped'); } };
}

// After a time limit: an error for each board the sync downloaded whose row is not on the device (as a stopped sync's
// rows, utils/sync_rollup.js confirmed_statuses 'not_saved'), in the shape the walk records board errors.
export function unsaved_board_errors(sync_progress, message) {
  var statuses = (sync_progress && sync_progress.board_statuses) || [];
  var seen = {};
  return confirmed_statuses(statuses, sync_progress).filter(function(s) {
    if(!s || s.status !== 'not_saved') { return false; }
    var ref = s.id || s.key;
    if(seen[ref]) { return false; } // a board can have more than one row (board_lookup and the pre-batch step)
    seen[ref] = true;
    return true;
  }).map(function(s) {
    return { board_id: s.id, board_key: s.key, error: message };
  });
}

export default {
  register_eventual_owner: register_eventual_owner,
  eventual_owners: eventual_owners,
  track_eventual_write: track_eventual_write,
  writes_pending: writes_pending,
  drain_eventual_stores: drain_eventual_stores,
  unsaved_board_errors: unsaved_board_errors
};
