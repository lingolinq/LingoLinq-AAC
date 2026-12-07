import { module, test } from 'qunit';
import RSVP from 'rsvp';
import { create_queue } from 'frontend/utils/board_download_queue';

/* utils/board_download_queue.js on its own: one scheduler for board downloads (sync and online), with the fetch passed
 * in as start(), so each test decides when an answer arrives. The adapter and sync wiring are tested with them
 * (docs/task-management/2026-12-06_shared-board-download-queue.md, PR 1 units U2 to U5). */
module('Unit | Utility | board download queue', function() {
  // A start() whose answers the test hands out: calls[i].resolve(payload) / .reject(err).
  function fetcher() {
    var calls = [];
    var start = function() {
      var d = RSVP.defer();
      calls.push(d);
      return d.promise;
    };
    return { calls: calls, start: start };
  }
  function settle() { return new RSVP.Promise(function(resolve) { setTimeout(resolve, 0); }); }
  function board(id, key, extra) { return { board: Object.assign({ id: id, key: key }, extra || {}) }; }

  test('a request by key and one by id for the same board share one download once the pair is known', async function(assert) {
    var q = create_queue({ slots: 4, reserved: { screen: 1, entry: 0 } });
    var f = fetcher();
    q.note_alias('1_7', 'amy/food');
    var by_key = q.request('amy/food', { lane: 3, identity: 'tok', start: f.start });
    var by_id = q.request('1_7', { lane: 3, identity: 'tok', start: f.start });
    await settle();
    assert.strictEqual(f.calls.length, 1, 'one download for key and id');
    f.calls[0].resolve(board('1_7', 'amy/food'));
    var answers = await RSVP.all([by_key, by_id]);
    assert.strictEqual(answers[0].board.id, '1_7');
    assert.strictEqual(answers[1], answers[0], 'both callers get the same answer');
  });

  test('an answer teaches the pair: a later request by the other name joins a running download', async function(assert) {
    var q = create_queue({ slots: 4, reserved: { screen: 1, entry: 0 } });
    var f = fetcher();
    var first = q.request('1_7', { lane: 3, identity: 'tok', start: f.start });
    q.note_board(board('1_7', 'amy/food').board); // e.g. the same board's JSON seen elsewhere
    var second = q.request('amy/food', { lane: 3, identity: 'tok', start: f.start });
    await settle();
    assert.strictEqual(f.calls.length, 1);
    f.calls[0].resolve(board('1_7', 'amy/food'));
    assert.strictEqual(await second, await first);
  });

  test('two requests made back to back, with no promise hop between them, start one download', async function(assert) {
    var q = create_queue({ slots: 4, reserved: { screen: 1, entry: 0 } });
    var started = 0;
    var start = function() { started++; return RSVP.resolve(board('1_7', 'amy/food')); };
    var a = q.request('1_7', { lane: 3, identity: 'tok', start: start });
    var b = q.request('1_7', { lane: 3, identity: 'tok', start: start });
    await RSVP.all([a, b]);
    assert.strictEqual(started, 1, 'the in-flight mark is set synchronously');
  });

  test('a request under another identity never joins (its download carries other credentials)', async function(assert) {
    var q = create_queue({ slots: 4, reserved: { screen: 1, entry: 0 } });
    var f = fetcher();
    q.request('1_7', { lane: 3, identity: 'tok-a', start: f.start });
    q.request('1_7', { lane: 3, identity: 'tok-b', start: f.start });
    await settle();
    assert.strictEqual(f.calls.length, 2, 'one download per identity');
  });

  test('the board on screen runs at once in the reserved slot while sync downloads fill the rest', async function(assert) {
    var q = create_queue({ slots: 3, reserved: { screen: 1, entry: 0 } });
    var sync = fetcher();
    var screen = fetcher();
    ['1_1', '1_2', '1_3', '1_4'].forEach(function(id) { q.request(id, { lane: 3, identity: 'tok', start: sync.start }); });
    await settle();
    assert.strictEqual(sync.calls.length, 2, 'sync uses only the unreserved slots');
    q.request('1_9', { lane: 0, identity: 'tok', start: screen.start });
    await settle();
    assert.strictEqual(screen.calls.length, 1, 'the board on screen did not wait for sync');
  });

  test('a queued board asked for again at a higher lane moves ahead of the boards queued before it', async function(assert) {
    var q = create_queue({ slots: 1, reserved: { screen: 0, entry: 0 } });
    var order = [];
    var gate = RSVP.defer();
    var start_for = function(id) { return function() { order.push(id); return id === '1_0' ? gate.promise : RSVP.resolve(board(id, 'k/' + id)); }; };
    q.request('1_0', { lane: 3, identity: 'tok', start: start_for('1_0') }); // holds the only slot
    q.request('1_1', { lane: 3, identity: 'tok', start: start_for('1_1') });
    q.request('1_2', { lane: 3, identity: 'tok', start: start_for('1_2') });
    q.request('1_2', { lane: 1, identity: 'tok', start: start_for('1_2') }); // entering that set
    gate.resolve(board('1_0', 'k/1_0'));
    await settle(); await settle(); await settle();
    assert.deepEqual(order, ['1_0', '1_2', '1_1'], 'the promoted board runs next');
  });

  test('promote moves queued boards to the front without starting a second download', async function(assert) {
    var q = create_queue({ slots: 1, reserved: { screen: 0, entry: 0 } });
    var order = [];
    var gate = RSVP.defer();
    var start_for = function(id) { return function() { order.push(id); return id === '1_0' ? gate.promise : RSVP.resolve(board(id, 'k/' + id)); }; };
    ['1_0', '1_1', '1_2', '1_3'].forEach(function(id) { q.request(id, { lane: 4, identity: 'tok', start: start_for(id) }); });
    q.promote(['1_3', '1_2'], 1);
    gate.resolve(board('1_0', 'k/1_0'));
    await settle(); await settle(); await settle(); await settle();
    assert.deepEqual(order, ['1_0', '1_3', '1_2', '1_1']);
  });

  test('on_start runs when the request leaves the queue, not when it is queued', async function(assert) {
    var q = create_queue({ slots: 1, reserved: { screen: 0, entry: 0 } });
    var gate = RSVP.defer();
    var events = [];
    q.request('1_0', { lane: 3, identity: 'tok', start: function() { return gate.promise; } });
    q.request('1_1', { lane: 3, identity: 'tok', start: function() { return RSVP.resolve(board('1_1', 'k/1')); }, on_start: function() { events.push('1_1 started'); } });
    await settle();
    assert.deepEqual(events, [], 'still waiting for a slot');
    gate.resolve(board('1_0', 'k/0'));
    await settle(); await settle();
    assert.deepEqual(events, ['1_1 started']);
  });

  test('a save after the request was sent wins: that answer is not delivered, the board is fetched again', async function(assert) {
    var q = create_queue({ slots: 2, reserved: { screen: 0, entry: 0 } });
    var f = fetcher();
    var p = q.request('1_7', { lane: 3, identity: 'tok', start: f.start });
    await settle();
    q.invalidate('1_7'); // the person saved this board while the old copy was on the wire
    f.calls[0].resolve(board('1_7', 'amy/food', { current_revision: 'old' }));
    await settle();
    assert.strictEqual(f.calls.length, 2, 'fetched again after the save');
    f.calls[1].resolve(board('1_7', 'amy/food', { current_revision: 'new' }));
    assert.strictEqual((await p).board.current_revision, 'new');
  });

  test('a save marks the board under both names', async function(assert) {
    var q = create_queue({ slots: 2, reserved: { screen: 0, entry: 0 } });
    var f = fetcher();
    q.note_alias('1_7', 'amy/food');
    var p = q.request('1_7', { lane: 3, identity: 'tok', start: f.start });
    await settle();
    q.invalidate('amy/food');
    f.calls[0].resolve(board('1_7', 'amy/food', { current_revision: 'old' }));
    await settle();
    assert.strictEqual(f.calls.length, 2);
    f.calls[1].resolve(board('1_7', 'amy/food', { current_revision: 'new' }));
    assert.strictEqual((await p).board.current_revision, 'new');
  });

  test('reset at sign-out rejects queued requests and drops answers still on the wire', async function(assert) {
    var q = create_queue({ slots: 1, reserved: { screen: 0, entry: 0 } });
    var f = fetcher();
    var running = q.request('1_1', { lane: 3, identity: 'tok', start: f.start });
    var queued = q.request('1_2', { lane: 3, identity: 'tok', start: f.start });
    await settle();
    q.reset('signed out');
    f.calls[0].resolve(board('1_1', 'k/1'));
    var results = await RSVP.allSettled([running, queued]);
    assert.strictEqual(results[0].state, 'rejected', 'the answer on the wire is not handed on');
    assert.strictEqual(results[0].reason.error, 'reset');
    assert.strictEqual(results[1].state, 'rejected', 'the queued request is dropped');
    assert.strictEqual(f.calls.length, 1, 'the queued request never started');
    var after = q.request('1_1', { lane: 3, identity: 'tok', start: f.start });
    await settle();
    assert.strictEqual(f.calls.length, 2, 'after reset the same board downloads afresh');
    f.calls[1].resolve(board('1_1', 'k/1'));
    assert.strictEqual((await after).board.id, '1_1');
  });

  test('a failed download rejects every waiter, frees its slot and the next board starts', async function(assert) {
    var q = create_queue({ slots: 1, reserved: { screen: 0, entry: 0 } });
    var f = fetcher();
    var a = q.request('1_1', { lane: 3, identity: 'tok', start: f.start });
    var a2 = q.request('1_1', { lane: 3, identity: 'tok', start: f.start });
    var b = q.request('1_2', { lane: 3, identity: 'tok', start: f.start });
    await settle();
    f.calls[0].reject({ error: 'timeout' });
    var results = await RSVP.allSettled([a, a2]);
    assert.deepEqual(results.map(function(r) { return r.state; }), ['rejected', 'rejected']);
    await settle();
    assert.strictEqual(f.calls.length, 2, 'the next board started');
    f.calls[1].resolve(board('1_2', 'k/2'));
    assert.strictEqual((await b).board.id, '1_2');
    var again = q.request('1_1', { lane: 3, identity: 'tok', start: f.start });
    await settle();
    assert.strictEqual(f.calls.length, 3, 'a failed board is forgotten, so a later request starts afresh');
    f.calls[2].resolve(board('1_1', 'k/1'));
    await again;
  });

  // Review of U1 (adversary, 2026-12-07): the cases below each failed, or let a mutant through, before the fixes.
  test('a hint is used once: after that board finishes, a request with no lane runs at lane 0 again', async function(assert) {
    var q = create_queue({ slots: 2, reserved: { screen: 1, entry: 0 } });
    var f = fetcher();
    q.expect('1_9', 3);
    var first = q.request('1_9', { identity: 'tok', start: f.start });
    await settle();
    f.calls[0].resolve(board('1_9', 'k/9'));
    await first;
    var sync = fetcher();
    ['1_1', '1_2', '1_3'].forEach(function(id) { q.request(id, { lane: 3, identity: 'tok', start: sync.start }); });
    q.request('1_9', { identity: 'tok', start: f.start }); // the person opens it later: no lane given
    await settle();
    assert.strictEqual(f.calls.length, 2, 'it ran at once in the screen slot, not behind the sync');
  });

  test('the board on screen always has a slot of its own, even while a set is being entered', async function(assert) {
    var q = create_queue({ slots: 3, reserved: { screen: 1, entry: 1 } });
    var entry = fetcher();
    var screen = fetcher();
    ['1_1', '1_2', '1_3', '1_4'].forEach(function(id) { q.request(id, { lane: 4, identity: 'tok', start: entry.start }); });
    q.promote(['1_1', '1_2', '1_3', '1_4'], 1);
    await settle();
    assert.strictEqual(entry.calls.length, 2, 'set entry may not take the screen slot');
    q.request('1_9', { lane: 0, identity: 'tok', start: screen.start });
    await settle();
    assert.strictEqual(screen.calls.length, 1, 'the board on screen started at once');
  });

  test('sync and background work leave both reserved slots free', async function(assert) {
    var q = create_queue({ slots: 4, reserved: { screen: 1, entry: 1 } });
    var sync = fetcher();
    ['1_1', '1_2', '1_3', '1_4', '1_5'].forEach(function(id) { q.request(id, { lane: 2, identity: 'tok', start: sync.start }); });
    await settle();
    assert.strictEqual(sync.calls.length, 2, 'lanes 2 and below use slots minus both reservations');
    var entry = fetcher();
    q.request('1_8', { lane: 1, identity: 'tok', start: entry.start });
    await settle();
    assert.strictEqual(entry.calls.length, 1, 'set entry found its slot free');
  });

  test('a second save during the refetch is not missed either', async function(assert) {
    var q = create_queue({ slots: 2, reserved: { screen: 0, entry: 0 } });
    var f = fetcher();
    var p = q.request('1_7', { lane: 3, identity: 'tok', start: f.start });
    await settle();
    q.invalidate('1_7');
    f.calls[0].resolve(board('1_7', 'k/7', { current_revision: 'old' }));
    await settle();
    assert.strictEqual(f.calls.length, 2, 'refetched after the first save');
    q.invalidate('1_7');
    f.calls[1].resolve(board('1_7', 'k/7', { current_revision: 'mid' }));
    await settle();
    assert.strictEqual(f.calls.length, 3, 'refetched again after the second save');
    f.calls[2].resolve(board('1_7', 'k/7', { current_revision: 'new' }));
    assert.strictEqual((await p).board.current_revision, 'new');
  });

  test('saves that keep landing end in an error, never in a copy older than the last save', async function(assert) {
    var q = create_queue({ slots: 2, reserved: { screen: 0, entry: 0 } });
    var f = fetcher();
    var p = q.request('1_7', { lane: 3, identity: 'tok', start: f.start });
    var outcome = RSVP.allSettled([p]); // observed now: the rejection lands while the loop below waits
    for(var i = 0; i < 6; i++) {
      await settle();
      if(!f.calls[i]) { break; }
      q.invalidate('1_7');
      f.calls[i].resolve(board('1_7', 'k/7'));
    }
    var res = await outcome;
    assert.strictEqual(res[0].state, 'rejected');
    assert.strictEqual(res[0].reason.error, 'invalidated');
    assert.ok(f.calls.length <= 4, 'refetches are capped');
  });

  test('a save made before the request was sent does not cause a second download', async function(assert) {
    var q = create_queue({ slots: 2, reserved: { screen: 0, entry: 0 } });
    var f = fetcher();
    q.invalidate('1_7');
    var p = q.request('1_7', { lane: 3, identity: 'tok', start: f.start });
    await settle();
    f.calls[0].resolve(board('1_7', 'k/7'));
    await p;
    assert.strictEqual(f.calls.length, 1);
  });

  test('a save right after the send, before any answer, still wins (order is by count, not by clock)', async function(assert) {
    var q = create_queue({ slots: 2, reserved: { screen: 0, entry: 0 } });
    var f = fetcher();
    var p = q.request('1_7', { lane: 3, identity: 'tok', start: f.start });
    await settle();
    q.invalidate('1_7');
    f.calls[0].resolve(board('1_7', 'k/7', { current_revision: 'old' }));
    await settle();
    assert.strictEqual(f.calls.length, 2);
    f.calls[1].resolve(board('1_7', 'k/7', { current_revision: 'new' }));
    assert.strictEqual((await p).board.current_revision, 'new');
  });

  test('an on_start hook that throws does not hold its slot', async function(assert) {
    var q = create_queue({ slots: 1, reserved: { screen: 0, entry: 0 } });
    var f = fetcher();
    var a = q.request('1_1', { lane: 3, identity: 'tok', start: f.start, on_start: function() { throw new Error('hook'); } });
    var b = q.request('1_2', { lane: 3, identity: 'tok', start: f.start });
    await settle();
    f.calls[0].resolve(board('1_1', 'k/1'));
    await a;
    await settle();
    assert.strictEqual(f.calls.length, 2, 'the next board started');
    f.calls[1].resolve(board('1_2', 'k/2'));
    await b;
  });

  test('a caller joining a download already on the wire gets its on_start at once', async function(assert) {
    var q = create_queue({ slots: 1, reserved: { screen: 0, entry: 0 } });
    var f = fetcher();
    q.request('1_1', { lane: 3, identity: 'tok', start: f.start });
    await settle();
    var called = 0;
    q.request('1_1', { lane: 3, identity: 'tok', start: f.start, on_start: function() { called++; } });
    assert.strictEqual(called, 1);
    f.calls[0].resolve(board('1_1', 'k/1'));
  });

  test('after reset, a new request does not join the old download, and the old answer does not remove the new one', async function(assert) {
    var q = create_queue({ slots: 3, reserved: { screen: 0, entry: 0 } });
    var f = fetcher();
    var old = q.request('1_1', { lane: 3, identity: 'tok', start: f.start });
    await settle();
    q.reset('signed out');
    var fresh = q.request('1_1', { lane: 3, identity: 'tok', start: f.start }); // before the old answer arrives
    await settle();
    assert.strictEqual(f.calls.length, 2, 'a new download, not the old one');
    f.calls[0].resolve(board('1_1', 'k/1', { current_revision: 'old' }));
    await RSVP.allSettled([old]);
    var joined = q.request('1_1', { lane: 3, identity: 'tok', start: f.start });
    await settle();
    assert.strictEqual(f.calls.length, 2, 'the new download is still the one to join');
    f.calls[1].resolve(board('1_1', 'k/1', { current_revision: 'new' }));
    assert.strictEqual((await fresh).board.current_revision, 'new');
    assert.strictEqual(await joined, await fresh);
  });

  test('promote never moves a board down', async function(assert) {
    var q = create_queue({ slots: 1, reserved: { screen: 0, entry: 0 } });
    var order = [];
    var gate = RSVP.defer();
    var start_for = function(id) { return function() { order.push(id); return id === '1_0' ? gate.promise : RSVP.resolve(board(id, 'k/' + id)); }; };
    q.request('1_0', { lane: 3, identity: 'tok', start: start_for('1_0') });
    q.request('1_1', { lane: 3, identity: 'tok', start: start_for('1_1') });
    q.request('1_2', { lane: 1, identity: 'tok', start: start_for('1_2') });
    q.promote(['1_2'], 4);
    gate.resolve(board('1_0', 'k/1_0'));
    await settle(); await settle(); await settle();
    assert.deepEqual(order, ['1_0', '1_2', '1_1']);
  });

  test('expect sets the lane a later request uses, unless the request names a higher one', async function(assert) {
    var q = create_queue({ slots: 1, reserved: { screen: 0, entry: 0 } });
    var order = [];
    var gate = RSVP.defer();
    var start_for = function(id) { return function() { order.push(id); return id === '1_0' ? gate.promise : RSVP.resolve(board(id, 'k/' + id)); }; };
    q.request('1_0', { lane: 3, identity: 'tok', start: start_for('1_0') });
    q.expect('1_1', 4); // the sync says this is background work
    q.request('1_1', { identity: 'tok', start: start_for('1_1') }); // no lane given: takes the hint
    q.request('1_2', { lane: 3, identity: 'tok', start: start_for('1_2') });
    gate.resolve(board('1_0', 'k/1_0'));
    await settle(); await settle(); await settle();
    assert.deepEqual(order, ['1_0', '1_2', '1_1'], 'the hinted request ran after lane 3');
  });
});
