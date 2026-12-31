import { module, test } from 'qunit';
import RSVP from 'rsvp';
import $ from 'jquery';
import { settled, waitUntil } from '@ember/test-helpers';
import { setupTest } from 'frontend/tests/helpers';
import { queryLog } from 'frontend/tests/helpers/ember_helper';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';
import { stubOnPersistence } from 'frontend/tests/helpers/persistence-stub';
import persistence from 'frontend/utils/persistence';
import { find_limits, late_deps } from 'frontend/utils/board_download';
import { sync_request, same_board } from 'frontend/utils/sync_board_wait';
import capabilities from 'frontend/utils/capabilities';

/* THE SYNC WAITS FOR A BOARD THAT IS STILL DOWNLOADING (#1212;
 * docs/task-management/2026-12-19_sync-stall-timeouts.md, "Design v9").
 *
 * On a slow link a board takes longer than the adapter's 15 s caller limit. The sync counted that as a failed try, so
 * boards ran out of retries while their downloads were still arriving, and were reported failed with their folders
 * never walked. These run the real board_lookup, store and adapter; only the network ($.realAjax) and the device
 * database calls are replaced. The caller limit is scaled, never waited for. */
module('Unit | Utility | board wait', function(hooks) {
  setupTest(hooks);

  var BOARD_URL = /\/api\/v1\/boards\//;
  var HOUR = 60 * 60 * 1000;

  function payload(id, extra) {
    return { board: Object.assign({ id: id, key: 'fetcher/board-' + id.replace('_', '-'), name: 'NEW', buttons: [], permissions: { view: true }, image_urls: {},
      grid: { rows: 1, columns: 1, order: [[null]] }, updated: '2026-12-29T10:00:00Z' }, extra || {}) };
  }

  hooks.beforeEach(function() {
    var ctx = this;
    this.store = this.owner.lookup('service:store');
    this.service = this.owner.lookup('service:persistence');
    this.prior = { real_lookup: queryLog.real_lookup, online: this.service.get('online'), limits: Object.assign({}, find_limits),
      force_reload: persistence.force_reload, ios_app: capabilities.ios_app, access_token: capabilities.access_token, progress: this.service.get('sync_progress') };
    queryLog.real_lookup = true;
    if(this.service.stashes) { this.service.stashes._was_online = undefined; }
    this.service.set('online', true);
    capabilities.ios_app = false;
    find_limits.caller_ms = 40;
    this.rows = {};
    this.requests = [];
    stubOnPersistence('find', function(store, id) {
      var row = ctx.rows[id];
      // The adapter reads {board: row}; the sync's own device read gets the same object with the row's fields.
      return row ? RSVP.resolve(Object.assign({}, row, { board: Object.assign({}, row) })) : RSVP.reject({ error: 'record not found' });
    });
    stubOnPersistence('store_eventually', function(store, obj) { return RSVP.resolve(obj); });
    stubOnPersistence('store', function(store, obj) { return RSVP.resolve(obj); });
    stub($, 'realAjax', function(options) {
      var d = $.Deferred();
      if(BOARD_URL.test(options.url)) { ctx.requests.push({ url: options.url, d: d }); } else { d.reject({ status: 0, readyState: 0 }, 'error', ''); }
      return d.promise();
    });
    this.service.set('sync_progress', { sync_id: 's1', root_user: '1_1', started_at: Date.now() });
  });

  hooks.afterEach(async function() {
    this.service.set('sync_progress', null);
    this.requests.forEach(function(r) { if(r.d.state() === 'pending') { r.d.reject({ status: 0, readyState: 0 }, 'abort', ''); } });
    await settled();
    restoreStubs();
    Object.keys(find_limits).forEach(function(k) { delete find_limits[k]; });
    Object.assign(find_limits, this.prior.limits);
    persistence.force_reload = this.prior.force_reload;
    capabilities.ios_app = this.prior.ios_app;
    capabilities.access_token = this.prior.access_token;
    queryLog.real_lookup = this.prior.real_lookup;
    if(this.service.stashes) { this.service.stashes._was_online = undefined; }
    this.service.set('online', this.prior.online);
    this.service.set('sync_progress', this.prior.progress);
  });

  function lookup(ctx, id) {
    var res = { done: false, board: null, error: null };
    ctx.service.board_lookup(id, {}, {}, 's1').then(function(b) { res.done = true; res.board = b; }, function(e) { res.done = true; res.error = e; });
    return res;
  }
  function name_of(res) { return res.board ? res.board.get('name') : null; }
  function wait(ms) { return new RSVP.Promise(function(resolve) { setTimeout(resolve, ms); }); }
  function until(fn) { return waitUntil(fn, { timeout: 3000 }); }
  function statuses(ctx) { return (ctx.service.get('sync_progress.board_statuses') || []).map(function(s) { return s.status; }); }

  test('a first download longer than several caller limits is answered by its one download', async function(assert) {
    var res = lookup(this, '1_960');
    await until(() => this.requests.length === 1);
    await wait(250); // six caller limits
    assert.false(res.done, 'still being looked up, not failed');
    this.requests[0].d.resolve(payload('1_960'));
    await until(() => res.done);
    assert.strictEqual(res.error, null);
    assert.strictEqual(name_of(res), 'NEW');
    assert.strictEqual(this.requests.length, 1, 'one download');
    assert.deepEqual(statuses(this), ['downloaded'], 'one entry');
  });

  test('a slow refresh is answered with the new copy, not the kept old one', async function(assert) {
    this.rows['1_961'] = payload('1_961', { name: 'OLD', retrieved: Date.now() - HOUR }).board;
    var res = lookup(this, '1_961');
    await until(() => this.requests.length === 1);
    await wait(250);
    assert.false(res.done, 'the old copy is not walked while the new one arrives');
    this.requests[0].d.resolve(payload('1_961'));
    await until(() => res.done);
    assert.strictEqual(name_of(res), 'NEW');
    assert.strictEqual(this.requests.length, 1, 'one download');
    assert.deepEqual(statuses(this), ['re-downloaded'], 'one entry');
  });

  test('a refresh that fails after a long wait reports the old copy as kept, never as re-downloaded', async function(assert) {
    this.rows['1_962'] = payload('1_962', { name: 'OLD', retrieved: Date.now() - HOUR }).board;
    var res = lookup(this, '1_962');
    await until(() => this.requests.length === 1);
    await wait(130);
    this.requests[0].d.reject({ status: 503, readyState: 4, responseText: '' }, 'error', '');
    await until(() => res.done);
    assert.strictEqual(name_of(res), 'OLD', 'the device copy is walked, as before');
    assert.deepEqual(statuses(this), ['kept']);
  });

  test('a first download that fails after a long wait fails the lookup, so the retry and its wait apply', async function(assert) {
    var res = lookup(this, '1_963');
    await until(() => this.requests.length === 1);
    await wait(130);
    this.requests[0].d.reject({ status: 503, readyState: 4, responseText: '' }, 'error', '');
    await until(() => res.done);
    assert.strictEqual(((res.error || {}).fakeXHR || {}).status, 503, 'the real failure');
    assert.strictEqual(this.requests.length, 1, 'no new download without the wait');
  });

  test('Cancel ends the wait within a caller limit, with the timeout the walk already handles', async function(assert) {
    var res = lookup(this, '1_964');
    await until(() => this.requests.length === 1);
    await wait(100);
    assert.false(res.done, 'waiting until then');
    this.service.set('sync_progress.canceled', true);
    await wait(100);
    assert.true(res.done, 'ended without waiting for the download');
    assert.strictEqual((res.error || {}).error, 'timeout');
  });

  test('sign-out and a newer sync end the wait too', async function(assert) {
    var signed_out = lookup(this, '1_965');
    await until(() => this.requests.length === 1);
    await wait(100);
    assert.false(signed_out.done, 'waiting until then');
    this.service.set('sync_progress', null);
    await wait(120);
    assert.true(signed_out.done, 'sign-out clears sync_progress');
    this.service.set('sync_progress', { sync_id: 's1', started_at: Date.now() });
    var replaced = lookup(this, '1_966');
    await until(() => this.requests.length === 2);
    await wait(100);
    assert.false(replaced.done, 'waiting until then');
    this.service.set('sync_progress', { sync_id: 's2', started_at: Date.now() });
    await wait(120);
    assert.true(replaced.done, 'a newer sync');
  });

  test('in the iOS app the wait ends at its own limit, since a dead download there shows no sign', async function(assert) {
    capabilities.ios_app = true;
    find_limits.ios_wait_ms = 300;
    var res = lookup(this, '1_967');
    await until(() => this.requests.length === 1);
    await wait(120); // past the caller limit
    assert.false(res.done, 'still waiting');
    await until(() => res.done);
    assert.strictEqual((res.error || {}).error, 'timeout');
    assert.strictEqual(this.requests.length, 1);
  });

  test('two boards refreshed at the same moment both reach the server', async function(assert) {
    find_limits.caller_ms = 1000;
    this.rows['1_968'] = payload('1_968', { name: 'OLD', retrieved: Date.now() - HOUR }).board;
    this.rows['1_969'] = payload('1_969', { name: 'OLD', retrieved: Date.now() - HOUR }).board;
    var one = lookup(this, '1_968');
    var two = lookup(this, '1_969');
    await wait(150);
    assert.strictEqual(this.requests.length, 2, 'neither is answered from the device because the other asked last');
    this.requests.forEach(function(r) { r.d.resolve(payload(/968/.test(r.url) ? '1_968' : '1_969')); });
    await until(() => one.done && two.done);
    assert.deepEqual([name_of(one), name_of(two)], ['NEW', 'NEW']);
  });

  test('a board a person opens is still answered at the caller limit', async function(assert) {
    var error = null;
    this.store.findRecord('board', '1_970').then(function() {}, function(e) { error = e; });
    await until(() => error);
    assert.strictEqual(error.error, 'timeout');
  });

  test('an edit saved while the sync downloads the board is not overwritten', async function(assert) {
    this.rows['1_971'] = payload('1_971', { name: 'OLD', retrieved: Date.now() - HOUR }).board;
    var stored = [];
    stubOnPersistence('store_eventually', function(store, obj) { if(store === 'board') { stored.push(obj.board.name); } return RSVP.resolve(obj); });
    var res = lookup(this, '1_971');
    await until(() => this.requests.length === 1);
    await wait(100);
    this.rows['1_971'] = payload('1_971', { name: 'EDITED', updated: '2026-12-29T10:05:00Z' }).board; // the save's answer
    this.requests[0].d.resolve(payload('1_971')); // built before the save
    await until(() => res.done);
    assert.strictEqual(name_of(res), 'EDITED');
    assert.deepEqual(stored, [], 'the older answer is not written over it');
  });

  test('a device copy stamped in the future (a clock since corrected) does not stop the refresh', async function(assert) {
    this.rows['1_977'] = payload('1_977', { name: 'OLD', retrieved: Date.now() + 24 * HOUR }).board;
    this.service.set('sync_progress.key_lookups', {});
    var res = { done: false };
    this.store.push({ data: { id: '1_977', type: 'board', attributes: Object.assign({}, this.rows['1_977'], { retrieved: Date.now() - HOUR }) } });
    this.service.board_lookup('1_977', {}, { '1_977': 'newer' }, 's1').then(function(b) { res.done = true; res.board = b; }, function() { res.done = true; });
    await until(() => this.requests.length === 1);
    this.requests[0].d.resolve(payload('1_977'));
    await until(() => res.done);
    assert.strictEqual(name_of(res), 'NEW');
  });

  test('an edit waiting to be sent is kept, and the board is not reported as re-downloaded', async function(assert) {
    this.rows['1_978'] = payload('1_978', { name: 'OLD', retrieved: Date.now() - HOUR }).board;
    var res = lookup(this, '1_978');
    await until(() => this.requests.length === 1);
    this.rows['1_978'] = payload('1_978', { name: 'EDITED OFFLINE', changed: true }).board;
    this.requests[0].d.resolve(payload('1_978'));
    await until(() => res.done);
    assert.strictEqual(name_of(res), 'EDITED OFFLINE');
    assert.deepEqual(statuses(this), ['kept']);
    assert.true(res.board.get('button_set_needs_reload'), 'the server is answering, so its button set is still refreshed');
  });

  test('a refresh that fails after a long wait does not bring back the copy from before a save', async function(assert) {
    this.rows['1_979'] = payload('1_979', { name: 'OLD', retrieved: Date.now() - HOUR }).board;
    var res = lookup(this, '1_979');
    await until(() => this.requests.length === 1);
    this.rows['1_979'] = payload('1_979', { name: 'EDITED', updated: '2026-12-29T10:05:00Z' }).board; // saved while it downloads
    await wait(130);
    this.requests[0].d.reject({ status: 503, readyState: 4, responseText: '' }, 'error', '');
    await until(() => res.done);
    assert.strictEqual(name_of(res), 'EDITED');
    assert.deepEqual(statuses(this), ['kept']);
  });

  test('a newer server version wins over an older answer that reached the device later', async function(assert) {
    this.rows['1_980'] = payload('1_980', { name: 'OLD', retrieved: Date.now() - HOUR, updated: '2026-12-29T09:00:00Z' }).board;
    var res = lookup(this, '1_980');
    await until(() => this.requests.length === 1);
    this.rows['1_980'] = payload('1_980', { name: 'LATE OLD', retrieved: Date.now(), updated: '2026-12-29T09:30:00Z' }).board;
    this.requests[0].d.resolve(payload('1_980')); // updated at 10:00
    await until(() => res.done);
    assert.strictEqual(name_of(res), 'NEW');
  });

  test('an answer is not stored when the person signs out during the device read after it', async function(assert) {
    this.rows['1_981'] = payload('1_981', { name: 'OLD', retrieved: Date.now() - HOUR }).board;
    var stored = [];
    var reads = 0;
    var answered = false;
    var ctx = this;
    stubOnPersistence('store_eventually', function(store, obj) { if(store === 'board') { stored.push(obj.board.name); } return RSVP.resolve(obj); });
    stubOnPersistence('find', function(store, id) {
      if(answered) { reads++; capabilities.access_token = 'somebody_else'; }
      var row = ctx.rows[id];
      return row ? RSVP.resolve(Object.assign({}, row, { board: Object.assign({}, row) })) : RSVP.reject({ error: 'record not found' });
    });
    var res = lookup(this, '1_981');
    await until(() => this.requests.length === 1);
    answered = true;
    this.requests[0].d.resolve(payload('1_981'));
    await until(() => res.done);
    assert.true(reads > 0, 'the device was read after the answer');
    assert.deepEqual(stored, []);
    assert.strictEqual((res.error || {}).error, 'session changed');
  });

  test('a picture being fetched when the session changes is still answered: the session check is for boards', async function(assert) {
    find_limits.caller_ms = 1000;
    var asked = null;
    stub($, 'realAjax', function(options) {
      var d = $.Deferred();
      if(/\/api\/v1\/images\/1_905/.test(options.url)) { asked = d; } else { d.reject({ status: 0, readyState: 0 }, 'error', ''); }
      return d.promise();
    });
    var res = { image: null, error: null };
    this.store.findRecord('image', '1_905').then(function(i) { res.image = i; }, function(e) { res.error = e; });
    await until(() => !!asked); // a jQuery deferred is thenable: awaiting it would wait for its answer
    capabilities.access_token = 'just_signed_in';
    asked.resolve({ image: { id: '1_905', url: 'http://example.com/pic.png' } });
    await until(() => res.image || res.error);
    assert.strictEqual(res.error, null);
    assert.strictEqual(res.image.get('id'), '1_905');
  });

  test('a board rolled back on the server replaces an unchanged device copy with a later date', async function(assert) {
    this.rows['1_984'] = payload('1_984', { name: 'BEFORE ROLLBACK', retrieved: Date.now() - HOUR, updated: '2026-12-29T11:00:00Z', current_revision: 'r2' }).board;
    var res = lookup(this, '1_984');
    await until(() => this.requests.length === 1);
    this.requests[0].d.resolve(payload('1_984', { current_revision: 'r1' })); // updated at 10:00: a rollback brings the old date back
    await until(() => res.done);
    assert.strictEqual(name_of(res), 'NEW');
  });

  test('a save in the same second as the answer is kept', async function(assert) {
    this.rows['1_985'] = payload('1_985', { name: 'OLD', retrieved: Date.now() - HOUR, updated: '2026-12-29T09:00:00Z', current_revision: 'r1' }).board;
    var res = lookup(this, '1_985');
    await until(() => this.requests.length === 1);
    this.rows['1_985'] = payload('1_985', { name: 'EDITED', current_revision: 'r3' }).board; // also updated at 10:00:00
    this.requests[0].d.resolve(payload('1_985', { current_revision: 'r2' }));
    await until(() => res.done);
    assert.strictEqual(name_of(res), 'EDITED');
  });

  test('a save made after a download began is kept by a sync that joins that download later', async function(assert) {
    this.store.findRecord('board', 'fetcher/board-1-986').then(null, function() { }); // a person opens it by its key
    await until(() => this.requests.length === 1);
    this.rows['1_986'] = payload('1_986', { name: 'EDITED', updated: '2026-12-29T10:05:00Z', current_revision: 'r2' }).board;
    var res = lookup(this, '1_986');
    await wait(60);
    assert.strictEqual(this.requests.length, 1, 'the sync joined the running download');
    this.requests[0].d.resolve(payload('1_986', { current_revision: 'r1' })); // built before the save
    await until(() => res.done);
    assert.strictEqual(name_of(res), 'EDITED');
  });

  test('a board fresh in memory over an older device copy is downloaded, so the newer one is saved', async function(assert) {
    this.rows['1_987'] = payload('1_987', { name: 'OLD ON DEVICE', retrieved: Date.now() - HOUR, current_revision: 'r1' }).board;
    this.store.push({ data: { id: '1_987', type: 'board', attributes: payload('1_987', { retrieved: Date.now(), current_revision: 'r2' }).board } });
    var res = lookup(this, '1_987');
    await until(() => res.done || this.requests.length === 1);
    assert.strictEqual(this.requests.length, 1, 'asked for');
    if(this.requests[0]) { this.requests[0].d.resolve(payload('1_987', { current_revision: 'r2' })); }
    await until(() => res.done);
  });

  test('a board that is fresh in memory but not on the device is downloaded, so it is saved', async function(assert) {
    var stored = [];
    stubOnPersistence('store_eventually', function(store, obj) { if(store === 'board') { stored.push(obj.board.id); } return RSVP.resolve(obj); });
    this.store.push({ data: { id: '1_982', type: 'board', attributes: payload('1_982', { name: 'IN MEMORY', retrieved: Date.now() }).board } });
    var res = lookup(this, '1_982');
    await until(() => res.done || this.requests.length === 1);
    assert.strictEqual(this.requests.length, 1, 'asked for');
    if(this.requests[0]) { this.requests[0].d.resolve(payload('1_982')); }
    await until(() => res.done);
    assert.deepEqual(stored, ['1_982']);
    assert.deepEqual(statuses(this), ['re-downloaded']);
  });

  test('a board that is fresh in memory and on the device is not downloaded again', async function(assert) {
    var board = payload('1_983', { name: 'SAVED', retrieved: Date.now() }).board;
    this.rows['1_983'] = board;
    this.store.push({ data: { id: '1_983', type: 'board', attributes: Object.assign({}, board) } });
    var res = lookup(this, '1_983');
    await until(() => res.done);
    assert.strictEqual(this.requests.length, 0);
    assert.deepEqual(statuses(this), ['downloaded']);
  });

  test('a board the person opens during its first download stays open past the caller limit', async function(assert) {
    var res = lookup(this, '1_972');
    await until(() => this.requests.length === 1);
    var opened = this.store.push({ data: { id: '1_972', type: 'board', attributes: payload('1_972', { name: 'OPENED' }).board } });
    await wait(250);
    assert.false(opened.isDestroyed, 'the page still has its board');
    assert.false(opened.isDestroying);
    this.requests[0].d.resolve(payload('1_972'));
    await until(() => res.done);
    assert.strictEqual(res.board, opened, 'the same record, refreshed');
  });

  test('a device copy with no fetch time is reported as kept too, when the server fails', async function(assert) {
    this.rows['1_973'] = payload('1_973', { name: 'OLD' }).board; // as the batch download and a save write it
    var res = lookup(this, '1_973');
    await until(() => this.requests.length === 1);
    this.requests[0].d.reject({ status: 503, readyState: 4, responseText: '' }, 'error', '');
    await until(() => res.done);
    assert.deepEqual(statuses(this), ['kept']);
  });

  test('the sync does not use the shared force_reload key', async function(assert) {
    persistence.force_reload = 'board_somebody_elses';
    this.rows['1_974'] = payload('1_974', { name: 'OLD', retrieved: Date.now() - HOUR }).board;
    var res = lookup(this, '1_974');
    await until(() => this.requests.length === 1);
    this.requests[0].d.resolve(payload('1_974'));
    await until(() => res.done);
    assert.strictEqual(persistence.force_reload, 'board_somebody_elses');
  });

  test('a download longer than the sync\'s own step limits is not cut off by them', async function(assert) {
    var real = this.service.time_promise;
    var scaled = [];
    stubOnPersistence('time_promise', function(promise, msg, ms, busy) { // 30 s and 20 s, scaled
      if(msg === 'find board' || msg === 'reload board') { scaled.push(msg); ms = 60; }
      return real(promise, msg, ms, busy);
    });
    this.rows['1_976'] = payload('1_976', { name: 'OLD', retrieved: Date.now() - HOUR }).board;
    var first = lookup(this, '1_975');
    var refresh = lookup(this, '1_976');
    await until(() => this.requests.length === 2);
    await wait(300);
    assert.deepEqual([first.done, refresh.done], [false, false], 'both still waiting');
    this.requests.forEach(function(r) { r.d.resolve(payload(/975/.test(r.url) ? '1_975' : '1_976')); });
    await until(() => first.done && refresh.done);
    assert.deepEqual([name_of(first), name_of(refresh)], ['NEW', 'NEW']);
    assert.deepEqual(scaled.sort(), ['find board', 'find board', 'reload board'], 'the limits were the scaled ones');
  });

  test('the step limit does not run during the download, and gives the reads after it a full limit', function(assert) {
    var req = sync_request(Date.now() + 1000, function() { return false; });
    assert.false(req.busy(), 'a stuck device read before the download is still cut off');
    req.downloading = true;
    assert.true(req.busy());
    req.downloading = false;
    assert.true(req.busy(), 'once more after it ends');
    assert.false(req.busy());
    var quick = sync_request(Date.now() + 1000, function() { return false; });
    quick.downloading = true;
    quick.downloading = false;
    assert.true(quick.busy(), 'also when the download began and ended before the first check');
    assert.false(quick.busy());
  });

  test('a late board is written directly and tracked for the sync, not queued on the 200 ms ticker', async function(assert) {
    var calls = [];
    var write = wait(10).then(function() { return 'written'; });
    var db = {
      store: function(store, obj) { calls.push(['store', store, obj.board.id]); return write; },
      store_eventually: function(store, obj) { calls.push(['store_eventually', store, obj.board.id]); return RSVP.resolve(obj); },
      find: function() { return RSVP.reject({ error: 'record not found' }); }
    };
    var deps = late_deps(db, function() { return 'tok'; });
    var written = deps.store({ board: { id: 'land_4' } });
    assert.deepEqual(calls, [['store', 'board', 'land_4']], 'written now, not queued');
    assert.strictEqual((db.eventual_writes || []).length, 1, 'counted as in flight for the sync result (sync_write_drain)');
    assert.strictEqual(await written, 'written', 'and settles when the device write does');
    assert.strictEqual((db.eventual_writes || []).length, 0, 'no longer in flight once written');
  });

  test('two boards with no key are not taken for the same board', function(assert) {
    assert.false(same_board({ id: '1_1' }, { id: '1_2' }));
    assert.true(same_board({ id: '1_1', key: 'a/b' }, { id: '1_1' }));
    assert.true(same_board({ key: 'a/b' }, { id: '1_1', key: 'a/b' }));
  });
});
