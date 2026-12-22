import { module, test } from 'qunit';
import RSVP from 'rsvp';
import { drain_eventual_stores, track_eventual_write, writes_pending, unsaved_board_errors, eventual_owners } from 'frontend/utils/sync_write_drain';
import utilPersistence from 'frontend/utils/persistence';

/* A SYNC'S RESULT WAITS FOR ITS QUEUED WRITES (2026-11-29, issue #1341).
 *
 * The adapter saves fetched records through a queue written one record every 200 ms, and the sync said "succeeded"
 * while boards were still queued or being written. The sync now drains the queues before its result: one write at a
 * time, each after the previous one settled, until nothing is queued or in flight, the time limit passes, or Cancel
 * stops it. docs/task-management/2026-11-29_sync-success-after-writes.md.
 */
module('Unit | Utility | sync write drain', function() {
  // A queue owner whose writes answer when the test says so. `log` records each write as it starts.
  function owner(entries) {
    var o = { eventual_store: entries || [], log: [], answers: [] };
    o.store = function(store, obj) {
      var id = (obj[store] || obj).id;
      o.log.push(id);
      var answer = null;
      var p = new RSVP.Promise(function(resolve) { answer = resolve; });
      o.answers.push({ id: id, answer: answer });
      return p;
    };
    o.answer_next = function() { var a = o.answers.shift(); if(a) { a.answer(); } return a; };
    return o;
  }
  function settle() { return new RSVP.Promise(function(resolve) { setTimeout(resolve, 5); }); }

  test('nothing queued or in flight resolves drained at once', async function(assert) {
    var o = owner([]);
    assert.false(writes_pending([o]));
    var res = await drain_eventual_stores([o], { limit_ms: 10000 }).promise;
    assert.strictEqual(res.result, 'drained');
  });

  test('writes the queue one record at a time, each after the previous settled', async function(assert) {
    var o = owner([['board', { board: { id: 'b1' } }, null, true], ['board', { board: { id: 'b2' } }, null, true]]);
    var outcome = null;
    drain_eventual_stores([o], { limit_ms: 10000 }).promise.then(function(res) { outcome = res.result; });
    await settle();
    assert.deepEqual(o.log, ['b1'], 'the second write waits for the first');
    o.answer_next();
    await settle();
    assert.deepEqual(o.log, ['b1', 'b2']);
    assert.strictEqual(outcome, null, 'not drained while a write is in flight');
    o.answer_next();
    await settle();
    assert.strictEqual(outcome, 'drained');
    assert.strictEqual(o.eventual_store.length, 0);
  });

  test('a write the 200 ms ticker started is waited for, though the queue is empty', async function(assert) {
    var o = owner([]);
    var answer = null;
    track_eventual_write(o, new RSVP.Promise(function(resolve) { answer = resolve; }));
    assert.true(writes_pending([o]));
    var outcome = null;
    drain_eventual_stores([o], { limit_ms: 10000 }).promise.then(function(res) { outcome = res.result; });
    await settle();
    assert.strictEqual(outcome, null);
    answer();
    await settle();
    assert.strictEqual(outcome, 'drained');
    assert.deepEqual(o.eventual_writes, [], 'a settled write is no longer counted');
  });

  test('a record queued while draining (a board\'s pictures) is written too, and every owner is drained', async function(assert) {
    var a = owner([['board', { board: { id: 'b1' } }, null, true]]);
    var b = owner([['user', { user: { id: 'u1' } }, 'self', true]]);
    var outcome = null;
    drain_eventual_stores([a, b], { limit_ms: 10000 }).promise.then(function(res) { outcome = res.result; });
    await settle();
    a.eventual_store.push(['image', { id: 'i1' }, null, true]);
    a.answer_next();
    await settle();
    a.answer_next();
    await settle();
    b.answer_next();
    await settle();
    assert.deepEqual(a.log, ['b1', 'i1']);
    assert.deepEqual(b.log, ['u1']);
    assert.strictEqual(outcome, 'drained');
  });

  // Review of #1450 (M2): the limit is an idle limit. A healthy backlog whose writes keep landing may take longer than
  // the limit in total; only a stretch with no write settling ends the wait.
  test('writes that each land within the limit are all waited for, even when together they take longer', async function(assert) {
    var o = { eventual_store: [], log: [] };
    for(var i = 1; i <= 5; i++) { o.eventual_store.push(['board', { board: { id: 'b' + i } }, null, true]); }
    o.store = function(store, obj) {
      o.log.push((obj[store] || obj).id);
      return new RSVP.Promise(function(resolve) { setTimeout(resolve, 40); });
    };
    var res = await drain_eventual_stores([o], { limit_ms: 100 }).promise;
    assert.strictEqual(res.result, 'drained', 'about 200 ms in all, never 100 ms without a write landing');
    assert.deepEqual(o.log, ['b1', 'b2', 'b3', 'b4', 'b5']);
  });

  test('a write the 200 ms ticker started that lands also restarts the limit', async function(assert) {
    var o = owner([]);
    var answers = [];
    [0, 1, 2].forEach(function() { track_eventual_write(o, new RSVP.Promise(function(resolve) { answers.push(resolve); })); });
    var outcome = null;
    drain_eventual_stores([o], { limit_ms: 100 }).promise.then(function(res) { outcome = res.result; });
    await new RSVP.Promise(function(resolve) { setTimeout(resolve, 70); });
    answers[0]();
    await new RSVP.Promise(function(resolve) { setTimeout(resolve, 70); });
    answers[1]();
    await new RSVP.Promise(function(resolve) { setTimeout(resolve, 70); });
    assert.strictEqual(outcome, null, 'still waiting at 210 ms: a write landed every 70 ms');
    answers[2]();
    await settle();
    assert.strictEqual(outcome, 'drained');
  });

  test('a write that never settles ends the wait at the time limit, leaving the rest queued', async function(assert) {
    var o = owner([['board', { board: { id: 'b1' } }, null, true], ['board', { board: { id: 'b2' } }, null, true]]);
    var res = await drain_eventual_stores([o], { limit_ms: 30 }).promise;
    assert.strictEqual(res.result, 'timed_out');
    assert.deepEqual(o.log, ['b1']);
    assert.strictEqual(o.eventual_store.length, 1, 'the ticker writes the rest later');
  });

  // A write that outlived a whole time limit is abandoned: it must not hold every later sync for the full limit.
  test('a write still in flight when the time limit passes no longer holds a later drain', async function(assert) {
    var o = owner([['board', { board: { id: 'b1' } }, null, true]]);
    var first = await drain_eventual_stores([o], { limit_ms: 30 }).promise;
    assert.strictEqual(first.result, 'timed_out');
    assert.false(writes_pending([o]), 'the abandoned write is not counted');
    var second = await drain_eventual_stores([o], { limit_ms: 10000 }).promise;
    assert.strictEqual(second.result, 'drained');
    o.answer_next(); // settling it later changes nothing
    await settle();
    assert.false(writes_pending([o]));
  });

  // Cancel keeps tracking: the writes were not given a full time limit, and the next sync's own limit bounds them.
  test('a write in flight when the wait is stopped is still counted', async function(assert) {
    var o = owner([['board', { board: { id: 'b1' } }, null, true]]);
    var drain = drain_eventual_stores([o], { limit_ms: 10000 });
    await settle();
    drain.stop();
    await drain.promise;
    assert.true(writes_pending([o]));
    o.answer_next();
    await settle();
    assert.false(writes_pending([o]));
  });

  test('stop ends the wait at once', async function(assert) {
    var o = owner([['board', { board: { id: 'b1' } }, null, true]]);
    var drain = drain_eventual_stores([o], { limit_ms: 10000 });
    await settle();
    drain.stop();
    var res = await drain.promise;
    assert.strictEqual(res.result, 'stopped');
  });

  test('unsaved_board_errors names each downloaded board not yet on the device, once', function(assert) {
    var progress = {
      board_statuses: [
        { id: '1_1', key: 'fred/a', status: 'downloaded' },
        { id: '1_2', key: 'fred/b', status: 're-downloaded' },
        { id: '1_2', key: 'fred/b', status: 're-downloaded' },
        { id: '1_3', key: 'fred/c', status: 'downloaded' },
        { id: '1_4', key: 'fred/d', status: 'downloaded', error: 'failed' },
        { id: '1_5', key: 'fred/e', status: 'cached' }
      ],
      boards_done: { '1_1': true }
    };
    var errors = unsaved_board_errors(progress, 'not yet');
    assert.deepEqual(errors, [
      { board_id: '1_2', board_key: 'fred/b', error: 'not yet' },
      { board_id: '1_3', board_key: 'fred/c', error: 'not yet' }
    ]);
    assert.deepEqual(unsaved_board_errors(null, 'x'), []);
  });

  // The adapter queues on the utils module-local instance (utils/persistence.js findRecord); with window.persistence
  // cleared, the module's Proxy hands back that instance's own store_eventually.
  test('the utils module-local queue owner is registered, and the caller is listed once', function(assert) {
    var saved = window.persistence;
    window.persistence = null;
    var local_store_eventually;
    try { local_store_eventually = utilPersistence.store_eventually; } finally { window.persistence = saved; }
    assert.true(eventual_owners().some(function(o) { return o.store_eventually === local_store_eventually; }));
    var caller = { eventual_store: [] };
    var list = eventual_owners(caller);
    assert.strictEqual(list[0], caller);
    assert.strictEqual(eventual_owners(list[1]).filter(function(o) { return o === list[1]; }).length, 1);
  });
});
