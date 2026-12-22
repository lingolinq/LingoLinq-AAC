import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import LingoLinq from 'frontend/app';
import lingoLinqExtras from 'frontend/utils/extras';
import boardRevocation from 'frontend/utils/board_revocation';

/* Offline copies of boards a synced user can no longer view (utils/board_revocation.js).
 * Owner decision: such copies are MARKED (hidden from lists, blocked only offline), never deleted; never on network
 * errors, timeouts, 5xx or token/scope/valet refusals; never while a board is in use in
 * Speak Mode; never while any synced user (root or supervisee) can still view or owns the
 * board; reversible when access returns.
 */
module('Unit | Utility | board_revocation', function(hooks) {
  hooks.beforeEach(function() {
    var db = { board: {}, settings: {} };
    var writes = [];
    var removes = [];
    this.db = db;
    this.writes = writes;
    this.removes = removes;
    var storage = lingoLinqExtras.storage;
    this.realStorage = {
      find: storage.find, find_all: storage.find_all, store: storage.store, remove: storage.remove
    };
    storage.find = function(store, key) {
      var rec = db[store] && db[store][key];
      return rec ? RSVP.resolve(JSON.parse(JSON.stringify(rec))) : RSVP.reject({error: 'no record found'});
    };
    storage.find_all = function(store) {
      return RSVP.resolve(Object.keys(db[store] || {}).map(function(k) {
        return {store: store, data: JSON.parse(JSON.stringify(db[store][k]))};
      }));
    };
    storage.store = function(store, record) {
      writes.push({store: store, record: record});
      db[store][record.id || record.storageId] = JSON.parse(JSON.stringify(record));
      return RSVP.resolve(record);
    };
    storage.remove = function(store, id) {
      removes.push({store: store, id: id});
      return RSVP.resolve();
    };
    this.realAppState = LingoLinq.appState;
    LingoLinq.appState = EmberObject.create({speak_mode: false});
    boardRevocation.reset_for_tests();
  });

  hooks.afterEach(function() {
    var storage = lingoLinqExtras.storage;
    storage.find = this.realStorage.find;
    storage.find_all = this.realStorage.find_all;
    storage.store = this.realStorage.store;
    storage.remove = this.realStorage.remove;
    LingoLinq.appState = this.realAppState;
    boardRevocation.reset_for_tests();
  });

  function addBoard(db, id, extra) {
    db.board[id] = {id: id, key: 'owner/' + id, persisted: 12345, raw: Object.assign({id: id, key: 'owner/' + id, name: 'Board ' + id, current_revision: 'r1'}, extra || {})};
  }

  function persistFor(root_id) {
    return EmberObject.create({sync_progress: {root_user: root_id}});
  }

  function user(id, supervisee_ids) {
    return EmberObject.create({id: id, supervisees: (supervisee_ids || []).map(function(s) { return {id: s}; })});
  }

  function answer(revisions, revoked) {
    return function(opts) {
      answer.last_opts = opts;
      return RSVP.resolve({revisions: revisions, revoked_ids: revoked});
    };
  }

  test('parse_revisions_response reads the wrapped shape and treats the flat map as carrying no revoked list', function(assert) {
    var wrapped = boardRevocation.parse_revisions_response({revisions: {'1_1': 'a'}, revoked_ids: ['1_2', 'self']});
    assert.deepEqual(wrapped.revisions, {'1_1': 'a'});
    assert.deepEqual(wrapped.revoked_ids, ['1_2'], 'only board ids are kept');
    var flat = boardRevocation.parse_revisions_response({'1_1': 'a', 'owner/b': 'a'});
    assert.deepEqual(flat.revisions, {'1_1': 'a', 'owner/b': 'a'});
    assert.strictEqual(flat.revoked_ids, null);
  });

  test('a revoked board is marked after a full sync of every synced user, and not deleted', async function(assert) {
    addBoard(this.db, '1_1');
    addBoard(this.db, '1_2');
    var persist = persistFor('u1');
    var revisions = await boardRevocation.fetch_revisions(persist, user('u1'), answer({'1_1': 'r1', 'owner/1_1': 'r1'}, ['1_2']));
    assert.deepEqual(revisions, {'1_1': 'r1', 'owner/1_1': 'r1'}, 'the sync code still gets the flat map');
    assert.strictEqual(answer.last_opts.data.include_revoked, '1');
    assert.deepEqual(Object.keys(answer.last_opts.data), ['include_revoked'], 'no client-supplied ids are sent');
    assert.true(boardRevocation.skip_board(persist, 'u1', {id: '1_2'}), 'traversal skips it by id');
    assert.true(boardRevocation.skip_board(persist, 'u1', {key: 'owner/1_2'}), 'and by its local key');
    assert.false(boardRevocation.skip_board(persist, 'u1', {id: '1_1'}));
    assert.false(boardRevocation.skip_board(persist, 'u1', {id: '1_2', depth: 0, visit_source: 'home board'}), 'a revoked home board is still synced');
    assert.false(boardRevocation.skip_board(persist, 'u1', {key: 'owner/1_2', depth: 1, visit_source: 'sidebar board'}), 'a revoked sidebar board is still synced');
    assert.true(boardRevocation.skip_board(persist, 'u1', {id: '1_2', depth: 0, visit_source: 'starred board'}), 'other roots are skipped');
    assert.deepEqual(boardRevocation.settled_revocations(persist.get('sync_progress'), 'u1', []), ['1_2']);
    var told = [];
    var unsubscribe = boardRevocation.on_marked(function(ids) { told.push(ids); });
    try { await boardRevocation.apply_revocations(['1_2']); } finally { unsubscribe(); }
    assert.deepEqual(told, [['1_2']], 'listeners hear which boards the server revoked (item 9C: the memory cache drops them)');
    assert.true(this.db.board['1_2'].raw.revoked, 'marked on the local record');
    assert.strictEqual(this.db.board['1_2'].raw.name, 'Board 1_2', 'the rest of the copy is kept');
    assert.strictEqual(this.db.board['1_2'].persisted, 12345);
    assert.notOk(this.db.board['1_1'].raw.revoked, 'own viewable board untouched');
    assert.strictEqual(this.removes.length, 0, 'nothing removed');
    assert.true(await boardRevocation.is_revoked('1_2'));
    assert.false(await boardRevocation.is_revoked('1_1'));
  });

  test('a board a synced supervisee can still view, or owns, is not marked', function(assert) {
    assert.expect(1);
    var persist = persistFor('u1');
    var progress = persist.get('sync_progress');
    var done = boardRevocation.fetch_revisions(persist, user('u1', ['u2']), answer({}, ['1_2', '1_3'])).then(function() {
      // u2 owns 1_3 and can view it, so the server does not list it for u2
      return boardRevocation.fetch_revisions(persist, user('u2'), answer({'1_3': 'r'}, ['1_2']));
    }).then(function() {
      assert.deepEqual(boardRevocation.settled_revocations(progress, 'u1', []), ['1_2'], 'only the board both users lost');
    });
    return done;
  });

  test("a board outside a supervisee's synced tree is still settled from the root user's verdict", async function(assert) {
    var persist = persistFor('u1');
    var progress = persist.get('sync_progress');
    // the root's verdict already counts supervisee access; u2 does not sync 1_2, so says nothing about it
    await boardRevocation.fetch_revisions(persist, user('u1', ['u2']), answer({}, ['1_2']));
    await boardRevocation.fetch_revisions(persist, user('u2'), answer({'1_1': 'r'}, []));
    assert.deepEqual(boardRevocation.settled_revocations(progress, 'u1', []), ['1_2']);
  });

  test('a board a synced supervisee lists as viewable only by its key is not settled', async function(assert) {
    addBoard(this.db, '1_2');
    var persist = persistFor('u1');
    var progress = persist.get('sync_progress');
    await boardRevocation.fetch_revisions(persist, user('u1', ['u2']), answer({}, ['1_2', '1_3']));
    await boardRevocation.fetch_revisions(persist, user('u2'), answer({'owner/1_2': 'r'}, []));
    assert.deepEqual(boardRevocation.settled_revocations(progress, 'u1', []), ['1_3']);
  });

  test('nothing is decided when a supervisee did not sync, a supervisee failed, the sync had errors or was canceled', async function(assert) {
    var persist = persistFor('u1');
    var progress = persist.get('sync_progress');
    await boardRevocation.fetch_revisions(persist, user('u1', ['u2']), answer({}, ['1_2']));
    assert.strictEqual(boardRevocation.settled_revocations(progress, 'u1', []), null, 'supervisee u2 never reported');
    await boardRevocation.fetch_revisions(persist, user('u2'), answer({}, ['1_2']));
    assert.deepEqual(boardRevocation.settled_revocations(progress, 'u1', []), ['1_2'], 'control: both reported');
    assert.strictEqual(boardRevocation.settled_revocations(progress, 'u1', [{error: 'x'}]), null, 'board errors');
    progress.canceled = true;
    assert.strictEqual(boardRevocation.settled_revocations(progress, 'u1', []), null, 'canceled');
    progress.canceled = false;
    boardRevocation.note_failure(persist);
    assert.strictEqual(boardRevocation.settled_revocations(progress, 'u1', []), null, 'a supervisee sync failed');
  });

  test('a failed, timed-out or 5xx revisions request, or an older server, marks nothing', async function(assert) {
    assert.expect(11);
    addBoard(this.db, '1_2');
    var shapes = [
      {fakeXHR: {status: 500}, message: 'error', result: 'Internal Server Error'},
      {error: 'timeout'},
      {fakeXHR: {status: 0}},
      {fakeXHR: {status: 400, responseJSON: {error: 'Invalid token', invalid_token: true}}}
    ];
    for(var idx = 0; idx < shapes.length; idx++) {
      var persist = persistFor('u1');
      var err = shapes[idx];
      var caught = null;
      await boardRevocation.fetch_revisions(persist, user('u1'), function() { return RSVP.reject(err); }).then(null, function(e) { caught = e; });
      assert.strictEqual(caught, err, 'the rejection is passed through unchanged');
      assert.strictEqual(boardRevocation.finish_sync(persist, 'u1', []), null, 'no decision');
    }
    var old = persistFor('u1');
    await boardRevocation.fetch_revisions(old, user('u1'), function() { return RSVP.resolve({'1_1': 'r'}); });
    assert.strictEqual(boardRevocation.finish_sync(old, 'u1', []), null, 'flat response from an older server');
    assert.notOk(this.db.board['1_2'].raw.revoked);
    assert.strictEqual(this.writes.filter(function(w) { return w.store === 'board'; }).length, 0);
  });

  test('a mark is cleared once the board is no longer reported', async function(assert) {
    addBoard(this.db, '1_2');
    await boardRevocation.apply_revocations(['1_2']);
    assert.true(this.db.board['1_2'].raw.revoked);
    await boardRevocation.apply_revocations([]);
    assert.notOk(this.db.board['1_2'].raw.revoked, 'cleared');
    assert.false(await boardRevocation.is_revoked('1_2'));
  });

  test('marks wait while Speak Mode is on and apply once it is off', async function(assert) {
    addBoard(this.db, '1_2');
    LingoLinq.appState.set('speak_mode', true);
    await boardRevocation.apply_revocations(['1_2']);
    assert.notOk(this.db.board['1_2'].raw.revoked, 'not marked during Speak Mode');
    assert.true(boardRevocation.has_deferred());
    assert.false(await boardRevocation.flush_deferred(), 'still in Speak Mode');
    LingoLinq.appState.set('speak_mode', false);
    assert.true(await boardRevocation.flush_deferred());
    assert.true(this.db.board['1_2'].raw.revoked, 'marked after Speak Mode');
    assert.false(boardRevocation.has_deferred());
  });

  test('without_revoked leaves out marked boards; blocks_route blocks one only offline, outside Speak Mode, and not a protected board', async function(assert) {
    addBoard(this.db, '1_1');
    addBoard(this.db, '1_2');
    await boardRevocation.apply_revocations(['1_2']);
    assert.deepEqual(await boardRevocation.without_revoked(['1_1', '1_2']), ['1_1']);
    var board = EmberObject.create({id: '1_2', key: 'owner/1_2'});
    var state = function(attrs) { return EmberObject.create(Object.assign({currentBoardState: {id: '1_1'}}, attrs || {})); };
    assert.true(await boardRevocation.blocks_route(board, state(), false), 'offline');
    assert.false(await boardRevocation.blocks_route(board, state(), true), 'online: the server decides');
    assert.false(await boardRevocation.blocks_route(board, state({currentBoardState: {id: '1_2'}}), false), 'board on screen');
    assert.false(await boardRevocation.blocks_route(board, state({currentBoardState: null, speak_mode: true}), false), 'Speak Mode, even with nothing on screen');
    assert.false(await boardRevocation.blocks_route(board, state({currentUser: {preferences: {home_board: {id: '1_2'}}}}), false), 'home board');
    assert.false(await boardRevocation.blocks_route(board, state({referenced_user: {preferences: {sidebar_boards: [{key: 'owner/1_2'}]}}}), false), 'sidebar board');
    assert.false(await boardRevocation.blocks_route(board, state({sessionUser: {supervisees: [{home_board_key: 'owner/1_2'}]}}), false), "supervisee's home board");
  });

  test('any permission-checked board_revisions response that lists a marked board as viewable clears it, even if the sync then fails', async function(assert) {
    addBoard(this.db, '1_2');
    addBoard(this.db, '1_3');
    await boardRevocation.apply_revocations(['1_2', '1_3']);
    var persist = persistFor('u1');
    await boardRevocation.fetch_revisions(persist, user('u1', ['u2']), answer({'owner/1_2': 'r1'}, ['1_3']));
    boardRevocation.note_failure(persist);
    assert.strictEqual(boardRevocation.finish_sync(persist, 'u1', [{error: 'x'}]), null, 'the sync settles nothing');
    assert.notOk(this.db.board['1_2'].raw.revoked, 'listed by key as viewable: cleared');
    assert.false(await boardRevocation.is_revoked('1_2'));
    assert.true(this.db.board['1_3'].raw.revoked, 'still revoked: kept');
    var old = persistFor('u1');
    await boardRevocation.fetch_revisions(old, user('u1'), function() { return RSVP.resolve({'1_3': 'r'}); });
    assert.true(this.db.board['1_3'].raw.revoked, 'a flat response from an older server is no evidence');
  });

  test('clear_mark clears one board and drops it from held-back marks', async function(assert) {
    addBoard(this.db, '1_2');
    addBoard(this.db, '1_3');
    await boardRevocation.apply_revocations(['1_2']);
    LingoLinq.appState.set('speak_mode', true);
    await boardRevocation.apply_revocations(['1_2', '1_3']);
    assert.true(boardRevocation.has_deferred());
    assert.true(await boardRevocation.clear_mark('1_2'));
    assert.notOk(this.db.board['1_2'].raw.revoked);
    await boardRevocation.clear_mark('1_3');
    assert.false(boardRevocation.has_deferred(), 'the held-back mark for 1_3 is dropped');
    LingoLinq.appState.set('speak_mode', false);
    assert.false(await boardRevocation.flush_deferred());
    assert.notOk(this.db.board['1_3'].raw.revoked);
  });

  // Board revocation is a fix with no off switch (owner decision, 2026-10-13): a response that still
  // carries revocation_enabled: false (an older server build) changes nothing.
  test('a response saying revocation_enabled false is ignored: marks still apply and a denial still refuses the local copy', async function(assert) {
    assert.expect(4);
    addBoard(this.db, '1_2');
    await boardRevocation.apply_revocations(['1_2']);
    var denied = {fakeXHR: {status: 400, responseJSON: {error: 'Not authorized', unauthorized: true, permission: 'view'}}};
    var realSession = LingoLinq.session;
    LingoLinq.session = EmberObject.create({as_user_id: null});
    var appState = EmberObject.create({sessionUser: {supervisees: []}, currentBoardState: {id: '1_1'}});
    try {
      await boardRevocation.fetch_revisions(persistFor('u1'), user('u1'), function() {
        return RSVP.resolve({revisions: {}, revoked_ids: [], revocation_enabled: false});
      });
      assert.true(await boardRevocation.is_revoked('1_2'), 'the mark still applies');
      assert.true(boardRevocation.is_revoked_raw({revoked: true}), 'a stored mark still counts');
      assert.deepEqual(await boardRevocation.without_revoked(['1_2']), [], 'it is left out of lists');
      assert.true(boardRevocation.route_refuses_local(denied, appState), 'a real denial still refuses the local copy');
    } finally {
      LingoLinq.session = realSession;
    }
  });

  test('a mark written from an earlier snapshot keeps a board downloaded since then', async function(assert) {
    addBoard(this.db, '1_2');
    await boardRevocation.apply_revocations(['1_2']);
    var persist = persistFor('u1');
    // the root fetch reads the local boards once; the supervisee fetch reuses that snapshot
    await boardRevocation.fetch_revisions(persist, user('u1', ['u2']), answer({}, ['1_2']));
    this.db.board['1_2'].raw = Object.assign({}, this.db.board['1_2'].raw, {name: 'Downloaded during the sync', current_revision: 'r2'});
    await boardRevocation.fetch_revisions(persist, user('u2'), answer({'1_2': 'r2'}, []));
    assert.notOk(this.db.board['1_2'].raw.revoked, 'cleared');
    assert.strictEqual(this.db.board['1_2'].raw.name, 'Downloaded during the sync', 'the newer copy is kept');
    assert.strictEqual(this.db.board['1_2'].raw.current_revision, 'r2');
  });

  test('route_refuses_local spares a home or sidebar board', function(assert) {
    assert.expect(3);
    var err = {fakeXHR: {status: 400, responseJSON: {error: 'Not authorized', unauthorized: true, permission: 'view'}}};
    var realSession = LingoLinq.session;
    LingoLinq.session = EmberObject.create({as_user_id: null});
    try {
      var appState = EmberObject.create({sessionUser: {supervisees: [], preferences: {home_board: {id: '1_7', key: 'me/home'}, sidebar_boards: [{key: 'me/side'}]}}});
      assert.false(boardRevocation.route_refuses_local(err, appState, EmberObject.create({id: '1_7', key: 'me/home'})), 'home board');
      assert.false(boardRevocation.route_refuses_local(err, appState, EmberObject.create({id: '1_8', key: 'me/side'})), 'sidebar board');
      assert.true(boardRevocation.route_refuses_local(err, appState, EmberObject.create({id: '1_9', key: 'other/shared'})), 'control: any other board');
    } finally {
      LingoLinq.session = realSession;
    }
  });

  test('real_denial recognises only a real view refusal', function(assert) {
    assert.expect(10);
    var body = {error: 'Not authorized', unauthorized: true, permission: 'view', status: 400};
    assert.true(boardRevocation.real_denial({fakeXHR: {status: 400, responseJSON: body}, message: 'error', result: 'Not authorized'}), 'HTTP 400');
    assert.true(boardRevocation.real_denial({fakeXHR: {status: 200}, result: body}), 'X-Has-AppCache 200 carrying the 400 body');
    ['valet_blocked', 'device_scopes_none', 'scope_limited', 'invalid_token'].forEach(function(flag) {
      var b = Object.assign({}, body);
      b[flag] = true;
      assert.false(boardRevocation.real_denial({fakeXHR: {status: 400, responseJSON: b}}), flag);
    });
    assert.false(boardRevocation.real_denial({fakeXHR: {status: 500, responseJSON: {error: 'boom'}}}), '5xx');
    assert.false(boardRevocation.real_denial({error: 'timeout'}), 'timeout');
    assert.false(boardRevocation.real_denial({fakeXHR: {status: 0}}), 'offline');
    assert.false(boardRevocation.real_denial({fakeXHR: {status: 400, responseJSON: Object.assign({}, body, {permission: 'edit'})}}), 'not the view permission');
  });

  test('route_refuses_local only when the refusal speaks for every synced user', function(assert) {
    assert.expect(5);
    var err = {fakeXHR: {status: 400, responseJSON: {error: 'Not authorized', unauthorized: true, permission: 'view'}}};
    var realSession = LingoLinq.session;
    LingoLinq.session = EmberObject.create({as_user_id: null});
    try {
      assert.true(boardRevocation.route_refuses_local(err, EmberObject.create({sessionUser: {supervisees: []}})));
      assert.true(boardRevocation.route_refuses_local(err, EmberObject.create({sessionUser: {supervisees: [{id: 'u2'}]}})), 'the denial already counts supervisee access');
      assert.false(boardRevocation.route_refuses_local(err, EmberObject.create({sessionUser: null})), 'no session user loaded');
      assert.false(boardRevocation.route_refuses_local(err, EmberObject.create({sessionUser: {supervisees: []}, speak_mode: true})), 'Speak Mode keeps the local copy');
      LingoLinq.session = EmberObject.create({as_user_id: 'u9'});
      assert.false(boardRevocation.route_refuses_local(err, EmberObject.create({sessionUser: {supervisees: []}})), 'acting as another user');
    } finally {
      LingoLinq.session = realSession;
    }
  });
  // The gate the Basic and Modern board views use (routes/user/). Before the session user loads,
  // protected_board_refs cannot see that user's home and sidebar boards; acting as another user,
  // the marks speak for the wrong person. Neither may block a board.
  test('blocks_view_route never blocks before the session user loads or while acting as another user', async function(assert) {
    assert.expect(4);
    addBoard(this.db, '1_1');
    addBoard(this.db, '1_2');
    await boardRevocation.apply_revocations(['1_2']);
    var board = EmberObject.create({id: '1_2', key: 'owner/1_2'});
    var state = function(attrs) { return EmberObject.create(Object.assign({currentBoardState: {id: '1_1'}, sessionUser: {supervisees: []}}, attrs || {})); };
    var realSession = LingoLinq.session;
    LingoLinq.session = EmberObject.create({as_user_id: null});
    try {
      assert.true(await boardRevocation.blocks_view_route(board, state(), false), 'control: offline, acting as themselves');
      assert.false(await boardRevocation.blocks_view_route(board, state(), true), 'online: the server decides');
      assert.false(await boardRevocation.blocks_view_route(board, state({sessionUser: null}), false), 'session user not loaded yet');
      LingoLinq.session = EmberObject.create({as_user_id: 'u9'});
      assert.false(await boardRevocation.blocks_view_route(board, state(), false), 'acting as another user');
    } finally {
      LingoLinq.session = realSession;
    }
  });

  // A marked board drops out of the offline recent list (persistence find_recent). A home or
  // sidebar board is never blocked, so it is never marked either: it stays in that list.
  test('a home or sidebar board is never marked, and a mark it already carries is cleared', async function(assert) {
    addBoard(this.db, '1_1');
    addBoard(this.db, '1_2');
    addBoard(this.db, '1_3');
    await boardRevocation.apply_revocations(['1_1']);
    assert.true(this.db.board['1_1'].raw.revoked, 'marked while it was not a home board');
    LingoLinq.appState.set('sessionUser', {preferences: {home_board: {id: '1_1', key: 'owner/1_1'}, sidebar_boards: [{key: 'owner/1_2'}]}});
    await boardRevocation.apply_revocations(['1_1', '1_2', '1_3']);
    assert.notOk(this.db.board['1_1'].raw.revoked, 'home board: mark cleared');
    assert.notOk(this.db.board['1_2'].raw.revoked, 'sidebar board: not marked');
    assert.true(this.db.board['1_3'].raw.revoked, 'control: any other board is marked');
    assert.false(await boardRevocation.is_revoked('1_1'), 'home board: not listed as revoked');
  });

  test('marks held back in Speak Mode skip a board that has since become a home or sidebar board', async function(assert) {
    addBoard(this.db, '1_1');
    addBoard(this.db, '1_3');
    LingoLinq.appState.set('speak_mode', true);
    await boardRevocation.apply_revocations(['1_1', '1_3']);
    LingoLinq.appState.setProperties({speak_mode: false, referenced_user: {preferences: {sidebar_boards: [{id: '1_1'}]}}});
    assert.true(await boardRevocation.flush_deferred());
    assert.notOk(this.db.board['1_1'].raw.revoked, 'sidebar board: not marked');
    assert.true(this.db.board['1_3'].raw.revoked, 'control: any other board is marked');
  });
  // The sync's local snapshot keeps only what the decision reads, and the revisions request does
  // not wait for it.
  test('the revisions request starts before the local scan finishes, and the scan keeps no board content', async function(assert) {
    addBoard(this.db, '1_2');
    var storage = lingoLinqExtras.storage;
    var scan = storage.find_all;
    var release = null;
    storage.find_all = function(store) {
      var res = scan(store);
      return new RSVP.Promise(function(resolve) { release = function() { resolve(res); }; });
    };
    var persist = persistFor('u1');
    var requested = false;
    var done = boardRevocation.fetch_revisions(persist, user('u1'), function() {
      requested = true;
      return RSVP.resolve({revisions: {}, revoked_ids: ['1_2']});
    });
    assert.true(requested, 'requested while the scan is still running');
    release();
    await done;
    var local = await persist.get('sync_progress').revocation.local;
    assert.deepEqual(Object.keys(local.list[0]).sort(), ['id', 'key', 'revision', 'revoked'], 'id, key, revision and mark only');
    assert.deepEqual(boardRevocation.settled_revocations(persist.get('sync_progress'), 'u1', []), ['1_2'], 'the decision is unchanged');
  });

  // A mark decided from an earlier answer is written only if nothing newer has happened to the
  // board since: a download (a new revision) or a server answer that it is viewable.
  test('a mark is not written over a board downloaded since the decision, or one the server has since shown', async function(assert) {
    addBoard(this.db, '1_2');
    addBoard(this.db, '1_3');
    addBoard(this.db, '1_4');
    var persist = persistFor('u1');
    await boardRevocation.fetch_revisions(persist, user('u1'), answer({}, ['1_2', '1_3', '1_4']));
    var decision = boardRevocation.settled_decision(persist.get('sync_progress'), 'u1', []);
    this.db.board['1_2'].raw.current_revision = 'r2';
    await boardRevocation.clear_mark('1_3');
    await boardRevocation.settle(decision);
    assert.notOk(this.db.board['1_2'].raw.revoked, 'downloaded since: not marked');
    assert.notOk(this.db.board['1_3'].raw.revoked, 'loaded from the server since: not marked');
    assert.true(this.db.board['1_4'].raw.revoked, 'control: marked');
  });

  test('marks held back in Speak Mode skip a board downloaded since the decision', async function(assert) {
    addBoard(this.db, '1_2');
    addBoard(this.db, '1_3');
    var persist = persistFor('u1');
    await boardRevocation.fetch_revisions(persist, user('u1'), answer({}, ['1_2', '1_3']));
    var decision = boardRevocation.settled_decision(persist.get('sync_progress'), 'u1', []);
    LingoLinq.appState.set('speak_mode', true);
    await boardRevocation.settle(decision);
    this.db.board['1_2'].raw.current_revision = 'r2';
    LingoLinq.appState.set('speak_mode', false);
    assert.true(await boardRevocation.flush_deferred());
    assert.notOk(this.db.board['1_2'].raw.revoked, 'downloaded since: not marked');
    assert.true(this.db.board['1_3'].raw.revoked, 'control: marked');
  });

  // The synced users' own records name their home and sidebar boards, so a sync that settles
  // before the session user has loaded still never marks them.
  test("a synced user's home and sidebar boards, and a supervisee's home board, are never settled as revoked", async function(assert) {
    ['1_2', '1_3', '1_4', '1_6'].forEach(function(id) { addBoard(this.db, id); }, this);
    this.db.board['1_5'] = {id: '1_5', key: 'kid/home', raw: {id: '1_5', key: 'kid/home', current_revision: 'r1'}};
    var persist = persistFor('u1');
    var root = EmberObject.create({id: 'u1', supervisees: [{id: 'u2', home_board_key: 'kid/home'}],
      preferences: {home_board: {id: '1_2', key: 'owner/1_2'}, sidebar_boards: [{key: 'owner/1_3'}]}});
    var kid = EmberObject.create({id: 'u2', preferences: {sidebar_boards: [{id: '1_6'}]}});
    await boardRevocation.fetch_revisions(persist, root, answer({}, ['1_2', '1_3', '1_4', '1_5', '1_6']));
    await boardRevocation.fetch_revisions(persist, kid, answer({}, []));
    var progress = persist.get('sync_progress');
    assert.deepEqual(boardRevocation.settled_revocations(progress, 'u1', []), ['1_4']);
  });

  // A supervisor's device after the link to a supervisee is removed: the server no longer lets it
  // ask about that supervisee's boards, and the supervisor's own answer covers only their own tree.
  test('boards of a supervisee removed since the last settled sync are marked, unless a synced user can still view them', async function(assert) {
    addBoard(this.db, '1_1');
    var kidBoard = function(db, id, name) {
      db.board[id] = {id: id, key: 'kid/' + name, raw: {id: id, key: 'kid/' + name, current_revision: 'r1'}};
    };
    kidBoard(this.db, '2_5', 'talk');
    kidBoard(this.db, '2_6', 'shared');
    kidBoard(this.db, '2_7', 'home');
    var sup = {id: 'u2', user_name: 'kid', home_board_key: 'kid/home'};
    var first = persistFor('u1');
    await boardRevocation.fetch_revisions(first, EmberObject.create({id: 'u1', supervisees: [sup]}), answer({}, []));
    await boardRevocation.fetch_revisions(first, user('u2'), answer({'2_5': 'r1', '2_6': 'r1', '2_7': 'r1'}, []));
    await boardRevocation.settle(boardRevocation.settled_decision(first.get('sync_progress'), 'u1', []));
    assert.notOk(this.db.board['2_5'].raw.revoked, 'while supervised: not marked');

    var second = persistFor('u1');
    await boardRevocation.fetch_revisions(second, EmberObject.create({id: 'u1', supervisees: []}), answer({'2_6': 'r1'}, []));
    await boardRevocation.settle(boardRevocation.settled_decision(second.get('sync_progress'), 'u1', []));
    assert.true(this.db.board['2_5'].raw.revoked, "the removed supervisee's board is marked");
    assert.true(this.db.board['2_7'].raw.revoked, 'their home board too: it is no longer one of ours');
    assert.notOk(this.db.board['2_6'].raw.revoked, 'a board the supervisor can still view is not');
    assert.notOk(this.db.board['1_1'].raw.revoked, "the supervisor's own board is not");
  });

  test('removed-supervisee marks keep the never-mark cases and apply only to the same signed-in user', async function(assert) {
    var kidBoard = function(db, id, name) {
      db.board[id] = {id: id, key: 'kid/' + name, raw: {id: id, key: 'kid/' + name, current_revision: 'r1'}};
    };
    kidBoard(this.db, '2_5', 'talk');
    kidBoard(this.db, '2_8', 'side');
    kidBoard(this.db, '2_9', 'open');
    var sup = {id: 'u2', user_name: 'kid'};
    var first = persistFor('u1');
    await boardRevocation.fetch_revisions(first, EmberObject.create({id: 'u1', supervisees: [sup]}), answer({}, []));
    await boardRevocation.fetch_revisions(first, user('u2'), answer({}, []));
    await boardRevocation.settle(boardRevocation.settled_decision(first.get('sync_progress'), 'u1', []));

    var other = persistFor('u3');
    await boardRevocation.fetch_revisions(other, EmberObject.create({id: 'u3', supervisees: []}), answer({}, []));
    await boardRevocation.settle(boardRevocation.settled_decision(other.get('sync_progress'), 'u3', []));
    assert.notOk(this.db.board['2_5'].raw.revoked, 'another user signed in: nothing marked');

    var unsettled = persistFor('u1');
    await boardRevocation.fetch_revisions(unsettled, EmberObject.create({id: 'u1', supervisees: []}), answer({}, []));
    assert.strictEqual(boardRevocation.settled_decision(unsettled.get('sync_progress'), 'u1', [{error: 'x'}]), null, 'a sync with errors decides nothing');

    LingoLinq.appState.setProperties({referenced_user: {preferences: {sidebar_boards: [{key: 'kid/side'}]}}, currentBoardState: {id: '2_9'}});
    var second = persistFor('u1');
    await boardRevocation.fetch_revisions(second, EmberObject.create({id: 'u1', supervisees: []}), answer({}, []));
    var decision = boardRevocation.settled_decision(second.get('sync_progress'), 'u1', []);
    LingoLinq.appState.set('speak_mode', true);
    await boardRevocation.settle(decision);
    assert.notOk(this.db.board['2_5'].raw.revoked, 'Speak Mode: held back');
    LingoLinq.appState.set('speak_mode', false);
    await boardRevocation.flush_deferred();
    assert.true(this.db.board['2_5'].raw.revoked, 'marked once Speak Mode is off');
    assert.notOk(this.db.board['2_8'].raw.revoked, 'a sidebar board in use is never marked');
    assert.notOk(this.db.board['2_9'].raw.revoked, 'nor the board on screen');
  });
  // The user JSON carries at most 10 supervisees (lib/json_api/user.rb, supervisees[0, 10], sorted by
  // user_name), so a list of 10 may be cut short: a supervisee missing from it may still be supervised.
  async function settledSync(root_id, names) {
    var sups = names.map(function(name) { return {id: 'u_' + name, user_name: name}; });
    var persist = persistFor(root_id);
    await boardRevocation.fetch_revisions(persist, EmberObject.create({id: root_id, supervisees: sups}), answer({}, []));
    for(var idx = 0; idx < sups.length; idx++) {
      await boardRevocation.fetch_revisions(persist, user(sups[idx].id), answer({}, []));
    }
    return boardRevocation.settle(boardRevocation.settled_decision(persist.get('sync_progress'), root_id, []));
  }

  function ownedBoard(db, id, key) {
    db.board[id] = {id: id, key: key, raw: {id: id, key: key, current_revision: 'r1'}};
  }

  test('a supervisee pushed out of a capped list of 10 is not treated as removed; a real removal from a complete list still is', async function(assert) {
    ownedBoard(this.db, '2_1', 'j/home');
    ownedBoard(this.db, '2_2', 'c/talk');
    var ten = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
    await settledSync('u1', ten);
    // An eleventh supervisee sorts first, so the capped list now ends at i.
    await settledSync('u1', ['aa'].concat(ten.slice(0, 9)));
    assert.notOk(this.db.board['2_1'].raw.revoked, 'pushed out of the capped list: not marked');
    // The capped list and a full list can alternate between syncs.
    await settledSync('u1', ten);
    assert.notOk(this.db.board['2_1'].raw.revoked, 'still not marked');

    await settledSync('u2', ['a', 'b', 'c']);
    await settledSync('u2', ['a', 'b']);
    assert.true(this.db.board['2_2'].raw.revoked, 'control: removed from a complete list: marked');
  });

  test('a removed name stored before lists were checked for completeness is dropped', async function(assert) {
    ownedBoard(this.db, '2_1', 'j/home');
    this.db.settings.revocationSyncedSupervisees = {id: 'revocationSyncedSupervisees', storageId: 'revocationSyncedSupervisees',
      raw: {by_root: {u1: {supervisees: [{id: 'u_a', user_name: 'a'}], removed: ['j']}}}};
    await settledSync('u1', ['a']);
    assert.notOk(this.db.board['2_1'].raw.revoked, 'not marked');
    assert.deepEqual(this.db.settings.revocationSyncedSupervisees.raw.by_root.u1.removed, [], 'no longer stored as removed');
  });

  // Item 9C (PR #1268): the Modern board page is always in Speak Mode, where marks are held back until the
  // board is left. The memory cache must still hear about the revocation then, or the board stays in memory.
  test('in Speak Mode, listeners are told at once although the marks wait', async function(assert) {
    addBoard(this.db, '1_1');
    addBoard(this.db, '1_2');
    LingoLinq.appState.set('speak_mode', true);
    var told = [];
    var unsubscribe = boardRevocation.on_marked(function(ids) { told.push(ids); });
    try { await boardRevocation.apply_revocations(['1_2']); } finally { unsubscribe(); }
    assert.deepEqual(told, [['1_2']], 'told');
    assert.notOk(this.db.board['1_2'].raw.revoked, 'the mark itself waits for Speak Mode to end');
    assert.true(boardRevocation.has_deferred(), 'and is deferred');
  });

  test('a listener that throws does not fail the sync, and unsubscribing works', async function(assert) {
    addBoard(this.db, '1_2');
    var heard = 0;
    var bad = boardRevocation.on_marked(function() { throw new Error('listener problem'); });
    var good = boardRevocation.on_marked(function() { heard++; });
    try { await boardRevocation.apply_revocations(['1_2']); } finally { bad(); good(); }
    assert.strictEqual(heard, 1);
    assert.true(this.db.board['1_2'].raw.revoked, 'the sync still marked the board');
    await boardRevocation.apply_revocations(['1_2']);
    assert.strictEqual(heard, 1, 'no longer listening');
  });

  // Follow-up item 2 (docs/task-management/2026-11-22-offline-boards-followup.md): only the wrapped response comes from a
  // server that checks view permission, so only its revisions are marked as such; the sync records a server answer
  // from a revision match only then (services/persistence.js).
  test('fetch_revisions marks the revisions of a view-checked response, not of the older flat map', async function(assert) {
    var wrapped = await boardRevocation.fetch_revisions(persistFor('u1'), user('u1'), answer({'1_1': 'r1'}, []));
    assert.true(boardRevocation.view_checked(wrapped), 'wrapped: view-checked');
    assert.deepEqual(Object.keys(wrapped), ['1_1'], 'the mark is not a revision');
    var flat = await boardRevocation.fetch_revisions(persistFor('u1'), user('u1'), function() { return RSVP.resolve({'1_1': 'r1'}); });
    assert.false(boardRevocation.view_checked(flat), 'flat: not view-checked');
    assert.false(boardRevocation.view_checked(null));
  });

  // #1606: the record holds the first 10 supervisees, the sync's snapshot (sync_progress.supervisee_snapshot,
  // utils/supervisee_snapshot.js) holds the full list and whether it is complete. The decision uses the snapshot.
  function names(from, to) { var res = []; for(var n = from; n <= to; n++) { res.push('s' + String(n).padStart(2, '0')); } return res; }
  async function snapshotSync(root_id, full, complete) {
    var sups = full.map(function(name) { return {id: 'u_' + name, user_name: name}; });
    var persist = persistFor(root_id);
    // The record carries the server's first 10; the snapshot arrives after the root's revisions were asked for.
    await boardRevocation.fetch_revisions(persist, EmberObject.create({id: root_id, supervisees: sups.slice(0, 10)}), answer({}, []));
    persist.get('sync_progress').supervisee_snapshot = {list: sups, complete: complete};
    for(var idx = 0; idx < sups.length; idx++) {
      await boardRevocation.fetch_revisions(persist, user(sups[idx].id), answer({}, []));
    }
    var decision = boardRevocation.settled_decision(persist.get('sync_progress'), root_id, []);
    await boardRevocation.settle(decision);
    return decision;
  }

  test('a complete snapshot of 12 is the decision\'s list: every supervisee is expected, and a child removed later is marked', async function(assert) {
    ownedBoard(this.db, '3_1', 's12/home');
    var decision = await snapshotSync('u1', names(1, 12), true);
    assert.strictEqual(decision.supervisees.length, 12, 'all 12, not the record\'s 10');
    assert.true(decision.supervisees_complete);
    await snapshotSync('u1', names(1, 11), true);
    assert.true(this.db.board['3_1'].raw.revoked, 'removed from a complete list of 12: marked');
  });

  test('a snapshot that fell back (not complete) after a complete 12 marks no one', async function(assert) {
    ownedBoard(this.db, '3_1', 's12/home');
    ownedBoard(this.db, '3_2', 's11/home');
    await snapshotSync('u1', names(1, 12), true);
    await snapshotSync('u1', names(1, 10), false);
    assert.notOk(this.db.board['3_1'].raw.revoked, 'not marked');
    assert.notOk(this.db.board['3_2'].raw.revoked, 'not marked');
  });

  test('without a snapshot the decision uses the record, as before', async function(assert) {
    var persist = persistFor('u1');
    var sups = names(1, 3).map(function(name) { return {id: 'u_' + name, user_name: name}; });
    await boardRevocation.fetch_revisions(persist, EmberObject.create({id: 'u1', supervisees: sups}), answer({}, []));
    for(var idx = 0; idx < sups.length; idx++) { await boardRevocation.fetch_revisions(persist, user(sups[idx].id), answer({}, [])); }
    var decision = boardRevocation.settled_decision(persist.get('sync_progress'), 'u1', []);
    assert.strictEqual(decision.supervisees.length, 3);
    assert.true(decision.supervisees_complete);
  });
});
