import RSVP from 'rsvp';

// One scheduler for every board download, offline sync and online loading alike
// (docs/task-management/2026-12-06_shared-board-download-queue.md, PR 1 unit U1). The queue never writes anything:
// it decides when a download starts, shares one download between callers asking for the same board, and hands
// the answer back. Each caller keeps its own writer (the sync's device writes, the cache's memory).
//
// - Dedupe: a board can be asked for by key or by id. Pairs learned from answers (note_board) or from button links
//   (note_alias) map both names to one entry. The entry is registered synchronously in request(), before any promise
//   hop, so a second caller in the same tick joins it (learnings-archive/2026-12.md, PR #1384). A request under
//   another identity (token and acting user, utils/request_identity.js) never joins: the running download carries
//   the credentials it started with (Codex review of #1322, P1).
// - Lanes, highest first: 0 the board on screen, 1 entering a set / the home set at sign-in, 2 tap and drawer
//   prefetch, 3 the offline sync walk, 4 background work. `reserved` slots are kept for lanes 0 and 1, so the board a
//   person opens never waits behind sync. A request for a queued board at a higher lane moves it up; promote() does
//   the same for a list.
// - on_start runs when a request leaves the queue, so callers can time the wire, not the wait.
// - invalidate(): an answer to a request sent before the mark is not handed on; the board is fetched again once, so
//   a save made while an older copy was on the wire wins.
// - reset(): sign-out. Queued requests are rejected and answers still on the wire are dropped ({error: 'reset'}).
// - A finished download (answer or failure) is forgotten, so a later request starts afresh, and its slot always goes
//   to the next request (learnings-archive/2026-11.md: a queue worker must continue or count itself out).

export var LANES = { screen: 0, entry: 1, prefetch: 2, sync: 3, background: 4 };
var PRIORITY_LANES = 1; // lanes 0..PRIORITY_LANES may use the reserved slots

export function create_queue(opts) {
  opts = opts || {};
  var slots = opts.slots || 6;
  var reserved = Math.min(opts.reserved === undefined ? 1 : opts.reserved, slots - 1);
  var now = opts.now || function() { return (new Date()).getTime(); };

  var aliases = {}; // any name -> canonical name (the id when known)
  var hints = {}; // canonical name -> lane, from expect()
  var invalidated_at = {}; // canonical name -> time of the last save
  var entries = {}; // slot key -> entry
  var waiting = []; // entries not started, in arrival order
  var running = 0;
  var generation = 0;

  function canon(name) {
    var seen = 0;
    while(aliases[name] && aliases[name] !== name && seen < 4) { name = aliases[name]; seen++; }
    return name;
  }
  function slot_key(name, identity) { return canon(name) + '#' + (identity || ''); }

  function note_alias(id, key) {
    if(!id || !key || id === key) { return; }
    var cid = canon(id);
    aliases[key] = cid;
    // an entry already queued under the key keeps working; new requests under either name now meet
    for(var k in entries) {
      var entry = entries[k];
      if(entry.name === key && !entries[cid + '#' + entry.identity]) {
        delete entries[k];
        entry.name = cid;
        entries[cid + '#' + entry.identity] = entry;
      }
    }
    if(hints[key] !== undefined && hints[cid] === undefined) { hints[cid] = hints[key]; }
    if(invalidated_at[key] && !(invalidated_at[cid] >= invalidated_at[key])) { invalidated_at[cid] = invalidated_at[key]; }
  }
  function note_board(json) {
    if(json && json.id && json.key) { note_alias(json.id, json.key); }
  }

  function free_slots(lane) {
    var limit = lane <= PRIORITY_LANES ? slots : slots - reserved;
    return running < limit;
  }
  function next_waiting() {
    var best = null;
    for(var i = 0; i < waiting.length; i++) {
      var e = waiting[i];
      if(!free_slots(e.lane)) { continue; }
      if(!best || e.lane < best.lane) { best = e; }
    }
    return best;
  }
  function pump() {
    var e = next_waiting();
    while(e) {
      waiting.splice(waiting.indexOf(e), 1);
      run(e);
      e = next_waiting();
    }
  }
  function forget(e) {
    var k = e.name + '#' + e.identity;
    if(entries[k] === e) { delete entries[k]; }
  }
  function finish(e) {
    running--;
    forget(e);
    pump();
  }
  function run(e) {
    running++;
    e.started = true;
    e.sent_at = now();
    e.callbacks.forEach(function(cb) { try { cb(); } catch(err) { /* a caller's hook never stops the queue */ } });
    var attempt = function() {
      var sent_at = now();
      var gen = e.generation;
      return new RSVP.Promise(function(resolve) { resolve(e.start()); }).then(function(res) {
        if(gen !== generation) { throw { error: 'reset' }; }
        if(res && res.board) { note_board(res.board); }
        var mark = invalidated_at[canon(e.name)];
        if(mark && mark >= sent_at && !e.refetched) {
          e.refetched = true; // fetched again once: the save is newer than this answer
          return attempt();
        }
        return res;
      }, function(err) {
        if(gen !== generation) { throw { error: 'reset' }; }
        throw err;
      });
    };
    attempt().then(function(res) {
      finish(e);
      e.defer.resolve(res);
    }, function(err) {
      finish(e);
      e.defer.reject(err);
    });
  }

  function request(name, ropts) {
    ropts = ropts || {};
    var identity = ropts.identity || '';
    var key = slot_key(name, identity);
    var cname = canon(name);
    var lane = ropts.lane;
    if(lane === undefined || lane === null) { lane = hints[cname] !== undefined ? hints[cname] : LANES.screen; }
    var e = entries[key];
    if(e) {
      if(ropts.on_start) { if(e.started) { try { ropts.on_start(); } catch(err) { /* ignored */ } } else { e.callbacks.push(ropts.on_start); } }
      if(!e.started && lane < e.lane) { e.lane = lane; pump(); }
      return e.defer.promise;
    }
    e = { name: cname, identity: identity, lane: lane, start: ropts.start, defer: RSVP.defer(), callbacks: [], started: false, generation: generation };
    if(ropts.on_start) { e.callbacks.push(ropts.on_start); }
    entries[key] = e;
    waiting.push(e);
    pump();
    return e.defer.promise;
  }

  function promote(names, lane) {
    lane = lane === undefined ? LANES.entry : lane;
    // later names in the list first, so the first name ends up at the front of its lane
    var list = [].concat(names || []);
    for(var i = list.length - 1; i >= 0; i--) {
      var cname = canon(list[i]);
      for(var j = 0; j < waiting.length; j++) {
        var e = waiting[j];
        if(e.name === cname && lane <= e.lane) {
          e.lane = lane;
          waiting.splice(j, 1);
          waiting.unshift(e);
          break;
        }
      }
    }
    pump();
  }

  function expect(name, lane) { hints[canon(name)] = lane; }

  function invalidate(name) {
    var t = now();
    var cname = canon(name);
    invalidated_at[cname] = t;
    if(name !== cname) { invalidated_at[name] = t; }
  }

  function reset() {
    generation++;
    var dropped = waiting;
    waiting = [];
    dropped.forEach(function(e) { forget(e); e.defer.reject({ error: 'reset' }); });
    for(var k in entries) { delete entries[k]; } // running answers are dropped when they arrive (generation check)
    hints = {};
    invalidated_at = {};
    aliases = {};
  }

  return {
    request: request,
    promote: promote,
    expect: expect,
    invalidate: invalidate,
    note_alias: note_alias,
    note_board: note_board,
    reset: reset,
    // read by tests and diagnostics
    status: function() { return { running: running, waiting: waiting.length, generation: generation }; }
  };
}
