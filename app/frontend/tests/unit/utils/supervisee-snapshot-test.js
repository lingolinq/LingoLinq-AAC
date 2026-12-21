import { module, test } from 'qunit';
import RSVP from 'rsvp';
import EmberObject from '@ember/object';
import { load_supervisee_snapshot, snapshot_for_sync, start_limited } from 'frontend/utils/supervisee_snapshot';

/* A SUPERVISOR'S SYNC READS THE WHOLE CASELOAD (#1606,
 * docs/task-management/2026-12-19_supervisor-sync-all-supervisees.md).
 *
 * The user JSON carries at most 10 supervisees (lib/json_api/user.rb, supervisees[0, 10]), and the record's list may
 * hold those 10 or the full list depending on writes the sync cannot see. The snapshot reads the full list from
 * GET /users/:id/supervisees when the record holds 10 or more, and says whether it is complete: a list that may be
 * cut short must never be taken as complete, or board revocation would mark every child after the cut as removed. */
module('Unit | Utility | supervisee_snapshot', function() {
  function row(n) { return {id: 'u_' + n, user_name: 'name' + String(n).padStart(2, '0')}; }
  function rows(from, to) { var res = []; for(var n = from; n <= to; n++) { res.push(row(n)); } return res; }
  function supervisor(list) { return EmberObject.create({id: '1_9', supervisees: list}); }
  function pages(answers) {
    var calls = [];
    var ajax = function(url, opts) {
      calls.push({url: url, opts: opts});
      var next = answers.shift();
      return typeof next === 'function' ? next() : RSVP.resolve(next);
    };
    ajax.calls = calls;
    return ajax;
  }

  test('fewer than 10 on the record is the whole list: no request, complete', async function(assert) {
    var ajax = pages([]);
    var snap = await load_supervisee_snapshot(supervisor(rows(1, 9)), ajax);
    assert.strictEqual(ajax.calls.length, 0);
    assert.true(snap.complete);
    assert.deepEqual(snap.list.map(function(s) { return s.id; }), rows(1, 9).map(function(s) { return s.id; }));
  });

  test('10 or more on the record reads every page of the full list, 50 a page, without duplicates', async function(assert) {
    var ajax = pages([
      {user: rows(1, 7), meta: {next_url: '/api/v1/users/1_9/supervisees?offset=7&per_page=50'}},
      {user: rows(7, 12), meta: {}}
    ]);
    var snap = await load_supervisee_snapshot(supervisor(rows(1, 10)), ajax);
    assert.strictEqual(ajax.calls.length, 2);
    assert.strictEqual(ajax.calls[0].url, '/api/v1/users/1_9/supervisees');
    assert.strictEqual(ajax.calls[0].opts.data.per_page, 50);
    assert.strictEqual(ajax.calls[1].url, '/api/v1/users/1_9/supervisees?offset=7&per_page=50');
    assert.true(snap.complete);
    assert.deepEqual(snap.list.map(function(s) { return s.id; }), rows(1, 12).map(function(s) { return s.id; }));
  });

  test('a failed page falls back to the record, not complete', async function(assert) {
    var ajax = pages([
      {user: rows(1, 7), meta: {next_url: '/api/v1/users/1_9/supervisees?offset=7&per_page=50'}},
      function() { return RSVP.reject({error: 'offline'}); }
    ]);
    var snap = await load_supervisee_snapshot(supervisor(rows(1, 10)), ajax);
    assert.false(snap.complete);
    assert.deepEqual(snap.list.map(function(s) { return s.id; }), rows(1, 10).map(function(s) { return s.id; }));
  });

  // A 200 answer with an HTML or empty body reaches the caller as {text: ...} or {} (utils/extras.js).
  [['an HTML body', {text: '<html></html>'}], ['an empty body', {}], ['a row without an id', {user: [row(1), {user_name: 'x'}], meta: {}}]].forEach(function(c) {
    test('a page with ' + c[0] + ' falls back to the record, not complete', async function(assert) {
      var ajax = pages([{user: rows(1, 7), meta: {next_url: '/api/v1/users/1_9/supervisees?offset=7&per_page=50'}}, c[1]]);
      var snap = await load_supervisee_snapshot(supervisor(rows(1, 10)), ajax);
      assert.false(snap.complete);
      assert.strictEqual(snap.list.length, 10);
    });
  });

  test('no list on the record is an empty, complete list', async function(assert) {
    var ajax = pages([]);
    var snap = await load_supervisee_snapshot(EmberObject.create({id: '1_9'}), ajax);
    assert.strictEqual(ajax.calls.length, 0);
    assert.true(snap.complete);
    assert.deepEqual(snap.list, []);
  });

  test('snapshot_for_sync writes onto the progress object it was given, and reports an incomplete list', async function(assert) {
    var asked = {sync_id: 'a'};
    var later = {sync_id: 'b'};
    var told = 0;
    var ajax = pages([function() { return RSVP.reject({error: 'offline'}); }]);
    await snapshot_for_sync(asked, supervisor(rows(1, 10)), ajax, function() { told++; });
    assert.false(asked.supervisee_snapshot.complete);
    assert.strictEqual(later.supervisee_snapshot, undefined, 'a later sync is not touched');
    assert.strictEqual(told, 1);
  });

  test('a request that throws at once falls back to the record, not complete', async function(assert) {
    var snap = await load_supervisee_snapshot(supervisor(rows(1, 10)), function() { throw new Error('no network layer'); });
    assert.false(snap.complete);
    assert.strictEqual(snap.list.length, 10);
  });

  test('start_limited starts at most the limit at once and every job in the end', async function(assert) {
    var running = 0, max = 0, started = 0, releases = [];
    var jobs = [1, 2, 3, 4, 5].map(function() {
      return function() { started++; running++; max = Math.max(max, running); var d = RSVP.defer(); releases.push(function() { running--; d.resolve(); }); return d.promise; };
    });
    var all = RSVP.all(start_limited(jobs, 2));
    var tick = function() { return new Promise(function(r) { setTimeout(r, 0); }); };
    await tick();
    while(releases.length) { releases.shift()(); await tick(); }
    await all;
    assert.strictEqual(max, 2);
    assert.strictEqual(started, 5);
  });
});
