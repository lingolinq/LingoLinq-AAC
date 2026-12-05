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
});
