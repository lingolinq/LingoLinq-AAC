import { module, test } from 'qunit';
import RSVP from 'rsvp';
import { settled, waitUntil } from '@ember/test-helpers';
import { setupTest } from 'frontend/tests/helpers';
import { queryLog } from 'frontend/tests/helpers/ember_helper';
import { restoreStubs } from 'frontend/tests/helpers/jasmine';
import { stubOnPersistence } from 'frontend/tests/helpers/persistence-stub';
import { find_limits } from 'frontend/utils/board_download';
import { note_server_reply, server_replies } from 'frontend/utils/sync_transport';
import capabilities from 'frontend/utils/capabilities';

/* A BOARD DOWNLOAD ENDS WHEN DATA STOPS, NOT AT A FIXED TOTAL TIME (#1212, sync plan item 1.2;
 * docs/task-management/2026-12-19_sync-stall-timeouts.md).
 *
 * On a slow link a 1.5 MB board can take minutes while bytes keep arriving; a fixed total limit cut those downloads
 * off and the next attempt started from zero. Now a board download is aborted only when no headers arrive within
 * header_ms of sending, or no bytes arrive for stall_ms after the headers; board_transport_ms is only the overall
 * ceiling. In the iOS app the page sees no headers or progress until a response is complete (Capacitor 8 buffers it),
 * so only the ceiling applies there.
 *
 * These run the real DSExtend findRecord, the app's $.ajax wrapper and real jQuery; only the browser's
 * XMLHttpRequest is replaced (the clock lives in the request's `xhr` factory, the one hook Ember Data's ajaxOptions
 * does not overwrite). Limits are scaled, never waited for in full. */
module('Unit | Utility | board stall transport', function(hooks) {
  setupTest(hooks);

  var BOARD_URL = /\/api\/v1\/boards\//;

  function FakeXhr() {
    this.readyState = 0; this.status = 0; this.statusText = ''; this.responseText = ''; this.responseType = '';
    this.listeners = {};
    FakeXhr.made.push(this);
  }
  ['onload', 'onerror', 'onabort', 'ontimeout', 'onreadystatechange'].forEach(function(k) { FakeXhr.prototype[k] = null; });
  FakeXhr.prototype.open = function(method, url) { this.method = method; this.url = url; this.readyState = 1; };
  FakeXhr.prototype.setRequestHeader = function() {};
  FakeXhr.prototype.overrideMimeType = function() {};
  FakeXhr.prototype.getAllResponseHeaders = function() { return this.readyState >= 2 ? 'content-type: application/json\r\n' : ''; };
  FakeXhr.prototype.addEventListener = function(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); };
  FakeXhr.prototype.removeEventListener = function(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter(function(f) { return f !== fn; }); };
  FakeXhr.prototype.fire = function(type) {
    var _this = this;
    (this.listeners[type] || []).slice().forEach(function(fn) { fn.call(_this, { type: type }); });
    if(this['on' + type]) { this['on' + type].call(this, { type: type }); }
  };
  FakeXhr.prototype.send = function() { this.sent_at = Date.now(); this.fire('loadstart'); if(FakeXhr.on_send) { FakeXhr.on_send(this); } };
  FakeXhr.prototype.abort = function() {
    if(this.done) { return; }
    this.done = true; this.aborted_after = Date.now() - this.sent_at;
    this.readyState = 4; this.status = 0;
    this.fire('readystatechange'); this.fire('abort'); this.fire('loadend');
    this.readyState = 0;
  };
  FakeXhr.prototype.headers_arrive = function() { if(this.done) { return; } this.readyState = 2; this.status = 200; this.statusText = 'OK'; this.fire('readystatechange'); };
  FakeXhr.prototype.chunk = function() { if(this.done) { return; } this.readyState = 3; this.fire('readystatechange'); this.fire('progress'); };
  FakeXhr.prototype.finish = function(body) {
    if(this.done) { return; }
    this.done = true; this.finished = true;
    this.responseText = JSON.stringify(body); this.readyState = 4;
    this.fire('readystatechange'); this.fire('load'); this.fire('loadend');
  };

  function board_payload(id) {
    return {
      board: { id: id, key: 'fetcher/board-' + id, name: 'Board ' + id, buttons: [],
        grid: { rows: 1, columns: 1, order: [[null]] }, updated: '2026-12-19T10:00:00Z' },
      images: [], sounds: []
    };
  }

  // The board's request, once the app has sent it.
  async function board_request() {
    await waitUntil(function() { return FakeXhr.made.some(function(x) { return BOARD_URL.test(x.url || '') && x.sent_at; }); }, { timeout: 2000 });
    return FakeXhr.made.filter(function(x) { return BOARD_URL.test(x.url || ''); })[0];
  }

  hooks.beforeEach(function() {
    this.store = this.owner.lookup('service:store');
    this.service = this.owner.lookup('service:persistence');
    this.prior = { real_lookup: queryLog.real_lookup, online: this.service.get('online'), limits: Object.assign({}, find_limits),
      xhr: window.XMLHttpRequest, ios_app: capabilities.ios_app };
    queryLog.real_lookup = true;
    if(this.service.stashes) { this.service.stashes._was_online = undefined; }
    this.service.set('online', true);
    // The caller waits longer than any case here, so each case sees the transport's own outcome.
    Object.assign(find_limits, { caller_ms: 1000, board_transport_ms: 3000, stall_ms: 60, header_ms: 80 });
    stubOnPersistence('find', function() { return RSVP.reject({ error: 'record not found' }); });
    stubOnPersistence('store_eventually', function(store, obj) { return RSVP.resolve(obj); });
    FakeXhr.made = [];
    FakeXhr.on_send = null;
    window.XMLHttpRequest = FakeXhr;
    capabilities.ios_app = false;
    this.timers = [];
  });

  hooks.afterEach(async function() {
    this.timers.forEach(function(t) { clearInterval(t); clearTimeout(t); });
    FakeXhr.made.forEach(function(x) { if(!x.done) { x.abort(); } });
    window.XMLHttpRequest = this.prior.xhr;
    note_server_reply(true);
    capabilities.ios_app = this.prior.ios_app;
    await settled();
    restoreStubs();
    Object.keys(find_limits).forEach(function(k) { delete find_limits[k]; });
    Object.assign(find_limits, this.prior.limits);
    queryLog.real_lookup = this.prior.real_lookup;
    if(this.service.stashes) { this.service.stashes._was_online = undefined; }
    this.service.set('online', this.prior.online);
  });

  test('a board stall transport download that keeps receiving data is never cut off, however long it runs', async function(assert) {
    var timers = this.timers;
    FakeXhr.on_send = function(xhr) {
      if(!BOARD_URL.test(xhr.url)) { return; }
      timers.push(setTimeout(function() { xhr.headers_arrive(); }, 10));
      var ticker = setInterval(function() { xhr.chunk(); }, 20); // well inside the 60 ms window, for 6 windows
      timers.push(ticker);
      timers.push(setTimeout(function() { clearInterval(ticker); xhr.finish(board_payload('1_951')); }, 400));
    };
    var found = this.store.findRecord('board', '1_951');
    var xhr = await board_request();
    var board = await found;
    assert.true(xhr.finished, 'the download ran to the end');
    assert.notOk(xhr.aborted_after, 'it was not aborted while data kept arriving');
    assert.strictEqual(board.get('key'), 'fetcher/board-1_951', 'and the board is answered');
  });

  test('a board stall transport download whose data stops is aborted after the no-data window', async function(assert) {
    find_limits.header_ms = 2000; // so only the no-data clock can end it this soon
    var timers = this.timers;
    FakeXhr.on_send = function(xhr) {
      if(!BOARD_URL.test(xhr.url)) { return; }
      timers.push(setTimeout(function() { xhr.headers_arrive(); xhr.chunk(); }, 10));
      // then nothing more arrives
    };
    var found = this.store.findRecord('board', '1_952');
    found.catch(function() {});
    var xhr = await board_request();
    await waitUntil(function() { return xhr.done; }, { timeout: 2500 });
    assert.ok(xhr.aborted_after, 'the download was aborted');
    assert.true(xhr.aborted_after < 1000, 'soon after the data stopped, not at the overall ceiling (' + xhr.aborted_after + ' ms)');
  });

  test('a board stall transport request that never gets headers is aborted at the header limit', async function(assert) {
    find_limits.stall_ms = 2000; // so only the header limit can end it this soon
    FakeXhr.on_send = function() {}; // no answer at all
    var found = this.store.findRecord('board', '1_953');
    found.catch(function() {});
    var xhr = await board_request();
    await waitUntil(function() { return xhr.done; }, { timeout: 2500 });
    assert.ok(xhr.aborted_after, 'the request was aborted');
    assert.true(xhr.aborted_after < 1000, 'at the header limit, not the overall ceiling (' + xhr.aborted_after + ' ms)');
  });

  test('a board stall transport request with no reply at all is noted, and any reply after it clears that', async function(assert) {
    FakeXhr.on_send = function() {};
    this.store.findRecord('board', '1_955').catch(function() {});
    var silent = await board_request();
    await waitUntil(function() { return silent.done; }, { timeout: 2500 });
    assert.false(server_replies(), 'nothing came back');
    FakeXhr.on_send = function(xhr) { if(BOARD_URL.test(xhr.url)) { xhr.headers_arrive(); } };
    this.store.findRecord('board', '1_956').catch(function() {});
    await waitUntil(function() { return FakeXhr.made.filter(function(x) { return BOARD_URL.test(x.url || '') && x.sent_at; }).length === 2; }, { timeout: 2000 });
    assert.true(server_replies(), 'the server is there');
    var stalled = FakeXhr.made.filter(function(x) { return BOARD_URL.test(x.url || ''); })[1];
    await waitUntil(function() { return stalled.done; }, { timeout: 2500 });
    assert.true(server_replies(), 'a download that stalls after a reply does not count as no reply');
  });

  test('a board stall transport download already past its headers clears that with its next bytes', async function(assert) {
    find_limits.stall_ms = 2000;
    FakeXhr.on_send = function(xhr) { if(/1_957/.test(xhr.url)) { xhr.headers_arrive(); } };
    var made = function(id) { return FakeXhr.made.filter(function(x) { return (x.url || '').indexOf(id) !== -1 && x.sent_at; })[0]; };
    this.store.findRecord('board', '1_957').catch(function() {});
    this.store.findRecord('board', '1_958').catch(function() {});
    await waitUntil(function() { return made('1_958') && made('1_958').done; }, { timeout: 2500 });
    assert.false(server_replies(), 'the other download got nothing');
    made('1_957').chunk();
    assert.true(server_replies());
  });

  test('a board stall transport download in the iOS app has only the overall ceiling', async function(assert) {
    capabilities.ios_app = true; // Capacitor delivers no headers or progress there until the response is complete
    var timers = this.timers;
    FakeXhr.on_send = function(xhr) {
      if(!BOARD_URL.test(xhr.url)) { return; }
      timers.push(setTimeout(function() { xhr.finish(board_payload('1_954')); }, 400)); // silent, then all at once
    };
    var found = this.store.findRecord('board', '1_954');
    var xhr = await board_request();
    var board = await found;
    assert.true(xhr.finished, 'a silent response that completes is kept');
    assert.notOk(xhr.aborted_after, 'with no header or no-data abort');
    assert.strictEqual(board.get('key'), 'fetcher/board-1_954');
  });
});
