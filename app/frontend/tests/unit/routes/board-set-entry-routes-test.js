import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import Service from '@ember/service';
import RSVP from 'rsvp';
import { settled } from '@ember/test-helpers';
import { setupTest } from '../../helpers';
import LingoLinq from 'frontend/app';
import boardDetailCache from 'frontend/utils/board_detail_cache';
import boardRevocation from 'frontend/utils/board_revocation';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';

/* Stage C through the routes themselves (review finding H2 on #1470): entering a top board holds the model until its
 * whole set is cached (utils/board_set_entry.js); a board-to-board hop, an error page, a copy served from the device,
 * a navigation that was superseded, and (Basic) a server that gave no answer do not hold it. The network is a stand-in
 * persistence service answering by URL, as in board-detail-device-copy-test.js. */
var ENTRY = { from: { name: 'user.index' } };
var HOP_MODERN = { from: { name: 'user.board-detail.index' } };
var HOP_BASIC = { from: { name: 'user.board-alt.index' } };
function board(key, id) { return { id: id, key: key, name: 'B', grid: { rows: 1, columns: 1, order: [[1]] }, buttons: [{ id: 1, label: 'want' }] }; }
function deferred() { var d = {}; d.promise = new RSVP.Promise(function(res, rej) { d.resolve = res; d.reject = rej; }); return d; }
function wait(ms) { return new RSVP.Promise(function(res) { setTimeout(res, ms); }); }

function setup(hooks) {
  hooks.beforeEach(function() {
    var _this = this;
    this.requests = [];
    this.handlers = [];
    this.device = {};
    this.realSession = LingoLinq.session;
    LingoLinq.session = EmberObject.create({ access_token: 'tok', as_user_id: null });
    this.owner.unregister('service:app-state');
    this.owner.register('service:app-state', Service.extend({ sessionUser: null, currentUser: null, speak_mode: false, hide_loading_overlay: function() { } }));
    this.appState = this.owner.lookup('service:app-state');
    // The page loading stops when the app that started it is gone (owner_gone(LingoLinq.appState) in
    // utils/board_detail_cache.js), so the global points at this test's stand-in, not an earlier test's torn-down app.
    this.realAppState = LingoLinq.appState;
    LingoLinq.appState = this.appState;
    this.appState.set('sessionUser', EmberObject.create({ user_name: 'me', supervisees: [], preferences: { device: { long_token: true } } }));
    this.owner.unregister('service:stashes');
    this.owner.register('service:stashes', Service.extend({ get: function() { return null; }, set: function() { }, persist: function() { } }));
    this.owner.unregister('service:session');
    this.owner.register('service:session', Service.extend({ access_token: 'tok', dead_session_response: function() { return false; } }));
    this.owner.unregister('service:persistence');
    this.owner.register('service:persistence', Service.extend({
      online: true,
      local_db_is_current_user: function() { return true; },
      ajax: function(url) {
        _this.requests.push(url);
        for (var i = 0; i < _this.handlers.length; i++) {
          var res = _this.handlers[i](url);
          if (res !== undefined) { return res; }
        }
        return RSVP.reject({ fakeXHR: { status: 404 } });
      },
      find: function(store, key) {
        var found = store === 'board' && _this.device[key];
        return found ? RSVP.resolve(JSON.parse(JSON.stringify(found))) : RSVP.reject({ error: 'record not found' });
      }
    }));
    this.realPersistence = window.persistence;
    window.persistence = this.owner.lookup('service:persistence');
    boardDetailCache.clear();
    stub(boardRevocation, 'blocks_view_route', function() { return RSVP.resolve(false); });
  });
  hooks.afterEach(function() {
    boardDetailCache.clear();
    restoreStubs();
    LingoLinq.session = this.realSession;
    LingoLinq.appState = this.realAppState;
    window.persistence = this.realPersistence;
  });
}
// The set under me/board: the root on page 0 and one folder, served when `page` resolves.
function serve_set(context, page) {
  context.handlers.push(function(url) {
    if (/\/boards\/me\/board\/tree\?root_only=1/.test(url)) { return RSVP.resolve({ root: { board: board('me/board', '1_7') } }); }
    if (/\/boards\/me\/board\/tree\?offset=0/.test(url)) {
      return page.then(function() { return { root: { board: board('me/board', '1_7') }, descendants: [{ board: board('me/food', '1_8') }] }; });
    }
    return undefined;
  });
}
var pages = function(context) { return context.requests.filter(function(u) { return /tree\?offset=/.test(u); }).length; };

module('Unit | Route | board set entry: Modern', function(hooks) {
  setupTest(hooks);
  setup(hooks);
  hooks.beforeEach(function() {
    this.route = this.owner.lookup('route:user/board-detail');
    this.route.modelFor = function() { return EmberObject.create({ user_name: 'me' }); };
    var controller = EmberObject.create();
    this.route.controllerFor = function() { return controller; };
  });

  test('entering from a page that is not a board waits for the whole set', async function(assert) {
    var page = deferred();
    serve_set(this, page.promise);
    var done = false;
    var model = this.route.model({ boardname: 'board' }, ENTRY).then(function(r) { done = true; return r; });
    await wait(100);
    assert.false(done, 'held while the set loads');
    page.resolve();
    var record = await model;
    assert.strictEqual(record.get('key'), 'me/board');
    assert.true(boardDetailCache.set_loaded('me/board'), 'the set is cached when the board shows');
    await settled();
  });

  test('a board-to-board hop does not wait', async function(assert) {
    var page = deferred();
    serve_set(this, page.promise);
    var record = null;
    this.route.model({ boardname: 'board' }, HOP_MODERN).then(function(r) { record = r; });
    await wait(150);
    assert.strictEqual(record ? record.get('key') : null, 'me/board', 'resolved at once, with the set still loading');
    page.resolve();
    await settled();
  });

  test('an error page does not wait', async function(assert) {
    var result = await this.route.model({ boardname: 'missing' }, ENTRY);
    assert.true(!!(result && result.error), 'the error result');
    assert.strictEqual(pages(this), 0, 'no set loading');
  });

  test('a copy served from the device does not wait', async function(assert) {
    this.device['me/board'] = board('me/board', '1_7');
    this.handlers.push(function(url) {
      if (/\/boards\/me\/board/.test(url)) { return RSVP.reject({ fakeXHR: { status: 0 }, message: 'error', result: '' }); }
      return undefined;
    });
    var result = await this.route.model({ boardname: 'board' }, ENTRY);
    assert.strictEqual(result ? result.get('key') : null, 'me/board', 'the device copy');
    assert.strictEqual(pages(this), 0, 'no set loading over the failing connection');
    await settled();
  });

  // A1 (adversarial review of the review fixes): a set larger than the page limit is held for once, not on every entry,
  // although every entry whose root is not cached starts Modern's own background warm.
  test('a set that stopped at the page limit is not held for again on the next entry', async function(assert) {
    var hang = false;
    this.handlers.push(function(url) {
      if (/\/boards\/me\/board\/tree\?root_only=1/.test(url)) { return RSVP.resolve({ root: { board: board('me/board', '1_7') } }); }
      var m = url.match(/\/boards\/me\/board\/tree\?offset=(\d+)/);
      if (!m) { return undefined; }
      if (hang) { return new RSVP.Promise(function() {}); }
      var n = Number(m[1]);
      var page = { descendants: [{ board: board('me/p' + n, '3_' + n) }], next_offset: n + 1 };
      if (n === 0) { page.root = { board: board('me/board', '1_7') }; }
      return RSVP.resolve(page);
    });
    await this.route.model({ boardname: 'board' }, ENTRY);
    await settled();
    assert.false(boardDetailCache.set_loaded('me/board'), 'the set is larger than the page limit');
    boardDetailCache.invalidate('me/board');
    hang = true;
    var done = false;
    var model = this.route.model({ boardname: 'board' }, ENTRY).then(function(r) { done = true; return r; });
    await wait(1000);
    assert.true(done, 'the second entry resolved within a second');
    var record = await model;
    assert.strictEqual(record ? record.get('key') : null, 'me/board');
  });

  // A2 (adversarial review of the review fixes): with the set's pages failing, later entries neither wait nor load it.
  test('a set whose pages fail is not held for again on the next entry', async function(assert) {
    this.handlers.push(function(url) {
      if (/\/boards\/me\/board\/tree\?root_only=1/.test(url)) { return RSVP.resolve({ root: { board: board('me/board', '1_7') } }); }
      if (/\/boards\/me\/board\/tree\?offset=/.test(url)) { return RSVP.reject({ fakeXHR: { status: 503 } }); }
      return undefined;
    });
    await this.route.model({ boardname: 'board' }, ENTRY);
    await settled();
    assert.strictEqual(pages(this), 1, 'the first entry: Modern\'s own warm failed, so no set load was started after it');
    boardDetailCache.invalidate('me/board');
    var before = pages(this);
    var started = performance.now();
    var record = await this.route.model({ boardname: 'board' }, ENTRY);
    assert.ok(performance.now() - started < 1000, 'the second entry resolved within a second');
    await settled();
    assert.strictEqual(record ? record.get('key') : null, 'me/board');
    assert.ok(pages(this) - before <= 1, 'at most Modern\'s own background warm asked for a page; no set load');
  });

  // F1 (second red-team pass): with a signed-in user the route starts a revision check before the entry; a check that
  // has not answered does not hold the entry.
  test('a revision check on the way does not hold the entry', async function(assert) {
    this.appState.set('currentUser', EmberObject.create({ id: '1_5', user_name: 'me' }));
    var checks = 0;
    this.handlers.push(function(url) {
      if (/\/board_revisions/.test(url)) { checks += 1; return new RSVP.Promise(function() {}); }
      return undefined;
    });
    serve_set(this, RSVP.resolve());
    var started = performance.now();
    var record = await this.route.model({ boardname: 'board' }, ENTRY);
    assert.ok(performance.now() - started < 1000, 'resolved within a second');
    assert.strictEqual(checks, 1, 'the check was on the way');
    assert.strictEqual(record ? record.get('key') : null, 'me/board');
    assert.true(boardDetailCache.set_loaded('me/board'), 'the set is cached');
    await settled();
  });

  // Review of #1470 (/review-pr, High after its adversarial check): Modern also marks the record its cache hit fills, so after a
  // switch to Basic the record Basic would edit is still known to be old (utils/old_copy_gate.js).
  test('an old cached copy marks the record Modern serves', async function(assert) {
    assert.expect(2);
    var raw = board('me/board', '1_7');
    boardDetailCache.set(raw);
    var store = this.owner.lookup('service:store');
    store.push(store.normalize('board', JSON.parse(JSON.stringify(raw))));
    var real_now = Date.now;
    Date.now = function() { return real_now() + 6 * 60 * 1000; };
    try {
      var record = await this.route.model({ boardname: 'board' }, HOP_MODERN);
      assert.strictEqual(record ? record.get('key') : null, 'me/board', 'served from the cache');
      assert.true(record.get('served_stale'), 'marked as an old copy');
    } finally {
      Date.now = real_now;
    }
    await settled();
  });

  // Modern idle tap (Traci 2026-12-06, seen in the app after a real 6-minute idle): the tap's own revision check answers
  // in time and confirms the copy, so the folder is not fetched again.
  test('a tap after more than 5 idle minutes uses the cached copy once the check confirms it', async function(assert) {
    assert.expect(3);
    var user = EmberObject.create({ id: '1_5', user_name: 'me' });
    this.appState.set('currentUser', user);
    var checks = 0;
    this.handlers.push(function(url) {
      if (/\/board_revisions/.test(url)) {
        checks += 1;
        if (checks === 1) { return RSVP.resolve({ '1_7': 'r1', 'me/board': 'r1' }); }
        return new RSVP.Promise(function(resolve) { setTimeout(function() { resolve({ '1_7': 'r1', 'me/board': 'r1' }); }, 100); });
      }
      return undefined;
    });
    var raw = board('me/board', '1_7');
    raw.current_revision = 'r1';
    boardDetailCache.set(raw);
    var store = this.owner.lookup('service:store');
    store.push(store.normalize('board', JSON.parse(JSON.stringify(raw))));
    await boardDetailCache.check_revisions(user, { force: true });
    var real_now = Date.now;
    Date.now = function() { return real_now() + 6 * 60 * 1000; };
    try {
      var before = this.requests.length;
      var record = await this.route.model({ boardname: 'board' }, HOP_MODERN);
      var fetched = this.requests.slice(before).filter(function(u) { return /\/boards\/me\/board(\/tree|$|\?)/.test(u); });
      assert.strictEqual(checks, 2, 'the tap started a check');
      assert.deepEqual(fetched, [], 'the folder was not fetched again');
      assert.strictEqual(record ? record.get('key') : null, 'me/board', 'served from the cache');
    } finally {
      Date.now = real_now;
    }
    await settled();
  });

  // Review F1 on 7e1b80c5b: a tap waiting on the revision check (idle) that is overtaken by another tap must not write its
  // board as the grid source when the check answers.
  test('a tap waiting on the revision check, overtaken by another, does not replace the board on screen', async function(assert) {
    assert.expect(2);
    var user = EmberObject.create({ id: '1_5', user_name: 'me' });
    this.appState.set('currentUser', user);
    var checks = 0;
    var release;
    this.handlers.push(function(url) {
      if (/\/board_revisions/.test(url)) {
        checks += 1;
        if (checks === 1) { return RSVP.resolve({ '1_6': 'ra', 'me/a': 'ra' }); }
        return new RSVP.Promise(function(resolve) { release = function() { resolve({ '1_6': 'ra', 'me/a': 'ra' }); }; });
      }
      return undefined;
    });
    var store = this.owner.lookup('service:store');
    var a = board('me/a', '1_6'); a.current_revision = 'ra';
    boardDetailCache.set(a);
    store.push(store.normalize('board', JSON.parse(JSON.stringify(a))));
    await boardDetailCache.check_revisions(user, { force: true });
    var real_now = Date.now;
    Date.now = function() { return real_now() + 31 * 60 * 1000; };
    try {
      var b = board('me/b', '1_9');
      boardDetailCache.set(b);
      store.push(store.normalize('board', JSON.parse(JSON.stringify(b))));
      var first = this.route.model({ boardname: 'a' }, HOP_MODERN);
      await this.route.model({ boardname: 'b' }, HOP_MODERN);
      assert.strictEqual(this.route.get('_raw_board_data.key'), 'me/b', 'b is the board on screen');
      release();
      await first;
      assert.strictEqual(this.route.get('_raw_board_data.key'), 'me/b', 'the overtaken tap did not replace it');
    } finally {
      Date.now = real_now;
    }
    await settled();
  });

  // Traci 2026-12-06, the industry pattern: a board outside the checked sets, 31 idle minutes later, opens from the cache
  // at once and is fetched again in the background, not before it shows.
  test('a tap 31 idle minutes later opens the cached board at once and refreshes it in the background', async function(assert) {
    assert.expect(3);
    var store = this.owner.lookup('service:store');
    var raw = board('me/board', '1_7');
    raw.current_revision = 'r1';
    boardDetailCache.set(raw);
    store.push(store.normalize('board', JSON.parse(JSON.stringify(raw))));
    this.handlers.push(function(url) {
      if (/\/boards\/me\/board$/.test(url)) { return RSVP.resolve({ board: raw }); }
      return undefined;
    });
    var real_now = Date.now;
    Date.now = function() { return real_now() + 31 * 60 * 1000; };
    try {
      var before = this.requests.length;
      var record = await this.route.model({ boardname: 'board' }, HOP_MODERN);
      var sent = this.requests.slice(before);
      assert.strictEqual(record ? record.get('key') : null, 'me/board', 'opened from the cache');
      assert.deepEqual(sent.filter(function(u) { return /tree\?/.test(u); }), [], 'no root or tree request before it showed');
      assert.strictEqual(sent.filter(function(u) { return /\/boards\/me\/board$/.test(u); }).length, 1, 'one background refresh');
    } finally {
      Date.now = real_now;
    }
    await settled();
  });

  // Review of #1470 (High, 2026-12-07): the page records when the copy on screen may be older than the server (served
  // from the cache more than 5 minutes after it was fetched), so the write gate can ask for the latest version first.
  test('a copy served from the cache more than 5 minutes after it was fetched is marked as possibly old', async function(assert) {
    assert.expect(2);
    var store = this.owner.lookup('service:store');
    var raw = board('me/board', '1_7');
    boardDetailCache.set(raw);
    store.push(store.normalize('board', JSON.parse(JSON.stringify(raw))));
    this.handlers.push(function(url) { if (/\/boards\/me\/board$/.test(url)) { return new RSVP.Promise(function() {}); } return undefined; });
    var controller = this.route.controllerFor('user.board-detail');
    await this.route.model({ boardname: 'board' }, HOP_MODERN);
    assert.false(!!controller.get('served_stale'), 'a copy fetched just now is current');
    var real_now = Date.now;
    Date.now = function() { return real_now() + 31 * 60 * 1000; };
    try {
      await this.route.model({ boardname: 'board' }, HOP_MODERN);
      assert.true(controller.get('served_stale'), '31 minutes later it may be old');
    } finally {
      Date.now = real_now;
    }
    await settled();
  });

  // Proposal review F1: current_revision hashes only the grid, buttons, visibility and translations (app/models/board.rb:969),
  // so a copy the revisions check confirmed can still carry an old name or picture: its age decides, not the confirmation.
  test('a copy the revisions check confirmed is still marked as possibly old by its age', async function(assert) {
    assert.expect(1);
    var user = EmberObject.create({ id: '1_5', user_name: 'me' });
    this.appState.set('currentUser', user);
    this.handlers.push(function(url) {
      if (/\/board_revisions/.test(url)) { return RSVP.resolve({ '1_7': 'r1', 'me/board': 'r1' }); }
      if (/\/boards\/me\/board$/.test(url)) { return new RSVP.Promise(function() {}); }
      return undefined;
    });
    var store = this.owner.lookup('service:store');
    var raw = board('me/board', '1_7');
    raw.current_revision = 'r1';
    boardDetailCache.set(raw);
    store.push(store.normalize('board', JSON.parse(JSON.stringify(raw))));
    var real_now = Date.now;
    try {
      Date.now = function() { return real_now() + 4 * 60 * 1000; };
      await boardDetailCache.check_revisions(user, { force: true });
      Date.now = function() { return real_now() + 6 * 60 * 1000; };
      await this.route.model({ boardname: 'board' }, HOP_MODERN);
      assert.true(this.route.controllerFor('user.board-detail').get('served_stale'), 'confirmed 2 minutes ago, fetched 6 minutes ago: may be old');
    } finally {
      Date.now = real_now;
    }
    await settled();
  });

  // Proposal review F2: a refusal for the board on screen goes through the route's own refusal path (device_copy_fetch_failed).
  test('a background refusal for the board on screen goes through the route\'s refusal path', async function(assert) {
    assert.expect(1);
    var calls = [];
    this.route.device_copy_fetch_failed = function(key, err, id) { calls.push([key, id]); };
    this.route.controllerFor('user.board-detail').set('model', EmberObject.create({ key: 'me/board', id: '1_7' }));
    this.handlers.push(function(url) {
      if (/\/boards\/me\/board$/.test(url)) { return RSVP.reject({ fakeXHR: { status: 400, responseJSON: { error: 'Not authorized', unauthorized: true, permission: 'view', status: 400 } } }); }
      return undefined;
    });
    boardDetailCache.set(board('me/board', '1_7'));
    var real_now = Date.now;
    Date.now = function() { return real_now() + 31 * 60 * 1000; };
    try {
      boardDetailCache.serve_cached('me/board');
      await wait(50);
      assert.deepEqual(calls, [['me/board', '1_7']], 'the route was told');
    } finally {
      Date.now = real_now;
    }
  });

  // Adversarial review of units 1-3 (2026-12-07), finding 2: the revisions check decides from live shares, while /tree's
  // permission lags an unshare, so reloading the board on screen fetched it again on every check. A revoked board leaves
  // the cache and stays on screen until the next open (as on develop); a refusal still takes the route's refusal path.
  test('a board the revisions check lists as revoked is not reloaded on screen', function(assert) {
    var refreshed = 0;
    var failed = 0;
    this.route.refresh = function() { refreshed += 1; };
    this.route.device_copy_fetch_failed = function() { failed += 1; };
    this.route.controllerFor('user.board-detail').set('model', EmberObject.create({ key: 'me/board', id: '1_7' }));
    this.route._refused_in_background('me/board', '1_7', null);
    assert.strictEqual(refreshed, 0, 'no reload');
    assert.strictEqual(failed, 0, 'no refusal path');
  });

  test('a navigation that was superseded does not wait', async function(assert) {
    var root = deferred();
    this.handlers.push(function(url) {
      if (/\/boards\/me\/first\/tree\?root_only=1/.test(url)) { return root.promise; }
      if (/\/boards\/me\/second\/tree\?root_only=1/.test(url)) { return RSVP.resolve({ root: { board: board('me/second', '1_9') } }); }
      if (/tree\?offset=/.test(url)) { return new RSVP.Promise(function() {}); }
      return undefined;
    });
    var first = this.route.model({ boardname: 'first' }, ENTRY);
    var second = this.route.model({ boardname: 'second' }, HOP_MODERN);
    await second;
    root.resolve({ root: { board: board('me/first', '1_6') } });
    var done = false;
    first.then(function() { done = true; });
    await wait(200);
    assert.true(done, 'the superseded entry resolved without waiting for its set');
    await settled();
  });
});

module('Unit | Route | board set entry: Basic', function(hooks) {
  setupTest(hooks);
  setup(hooks);
  hooks.beforeEach(function() {
    this.route = this.owner.lookup('route:user/board-alt');
    this.route.paramsFor = function() { return { user_id: 'me' }; };
    this.userRoute = this.owner.lookup('route:user');
    this.userRoute.set('owner_stand_in', false);
    // The board is in the cache, so the model resolves from it without a request.
    boardDetailCache.set(board('me/board', '1_7'));
  });

  test('entering from a page that is not a board waits for the whole set', async function(assert) {
    var page = deferred();
    serve_set(this, page.promise);
    var done = false;
    var model = this.route.model({ boardname: 'board' }, ENTRY).then(function(r) { done = true; return r; });
    await wait(100);
    assert.false(done, 'held while the set loads');
    page.resolve();
    var record = await model;
    assert.strictEqual(record.get('key'), 'me/board');
    assert.true(boardDetailCache.set_loaded('me/board'), 'the set is cached when the board shows');
    await settled();
  });

  test('a board-to-board hop does not wait', async function(assert) {
    var page = deferred();
    serve_set(this, page.promise);
    var record = await this.route.model({ boardname: 'board' }, HOP_BASIC);
    assert.strictEqual(record.get('key'), 'me/board');
    assert.strictEqual(pages(this), 0, 'no set loading on a hop');
    page.resolve();
    await settled();
  });

  test('when the server gave no answer, the entry does not wait', async function(assert) {
    this.userRoute.set('owner_stand_in', true);
    serve_set(this, new RSVP.Promise(function() {}));
    var record = await this.route.model({ boardname: 'board' }, ENTRY);
    assert.strictEqual(record.get('key'), 'me/board', 'the board shows at once');
    assert.strictEqual(pages(this), 0, 'no set loading over the failing connection');
    await settled();
  });

  // Review of #1470 (/review-pr, High after its adversarial check): the record Basic edits is marked when the page serves it
  // from an old cache copy, so the write gate (utils/old_copy_gate.js) asks for the latest version first.
  test('an old copy found by the board id (not the address) marks the record too', async function(assert) {
    assert.expect(1);
    var real_now = Date.now;
    Date.now = function() { return real_now() + 6 * 60 * 1000; };
    try {
      var record = await this.route.model({ boardname: '1_7' }, HOP_BASIC); // key 'me/1_7' misses, the id '1_7' serves
      assert.true(record.get('served_stale'), 'marked by the key that served the copy');
    } finally {
      Date.now = real_now;
    }
    await settled();
  });

  test('an old cached copy marks the record it serves; a fresh one clears the mark', async function(assert) {
    assert.expect(2);
    var real_now = Date.now;
    Date.now = function() { return real_now() + 6 * 60 * 1000; };
    try {
      var old = await this.route.model({ boardname: 'board' }, HOP_BASIC);
      assert.true(old.get('served_stale'), 'served from a copy over 5 minutes old: marked');
    } finally {
      Date.now = real_now;
    }
    boardDetailCache.set(board('me/board', '1_7'), { force: true });
    var fresh = await this.route.model({ boardname: 'board' }, HOP_BASIC);
    assert.false(fresh.get('served_stale'), 'served from a fresh copy: cleared');
    await settled();
  });
});
