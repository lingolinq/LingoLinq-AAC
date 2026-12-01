import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import offlineSpeak, { saved_for_speak } from 'frontend/utils/offline_speak_landing';

/* Whether offline Speak with no board to open goes to Boards on This Device (utils/offline_speak_landing.js;
 * docs/task-management/2026-12-01_offline-speak-no-home-board.md). The dashboard tests cover the landings; these cover
 * the decision's edges with a plain store and device. */
module('Unit | Utility | offline speak landing', function() {
  var user = EmberObject.create({ user_name: 'larry', preferences: {}, stats: {} });
  var persistence = EmberObject.create({ sync_log: [], board_verdicts: null });
  var store = { peekRecord: function() { return null; }, push: function(doc) { return EmberObject.create(doc.data.attributes); } };
  var row = function(id, key, extra) { return { data: { id: id, raw: Object.assign({ id: id, key: key, name: key, user_name: key.split('/')[0] }, extra || {}) } }; };
  var device = function(rows) { return { find_all: function() { return RSVP.resolve(rows); } }; };

  test('a board of the person\'s own on the device: yes', async function(assert) {
    assert.true(await saved_for_speak(store, user, persistence, { me: 'larry', storage: device([row('1_1', 'larry/talk')]) }));
  });

  test('only a revoked board on the device: no (the view would not list it)', async function(assert) {
    assert.false(await saved_for_speak(store, user, persistence, { me: 'larry', storage: device([row('1_1', 'larry/talk', { revoked: true })]) }));
  });

  test('on a device not trusted, only another owner\'s board: no (it cannot open there)', async function(assert) {
    var raw = row('2_1', 'sam/talk');
    assert.false(await saved_for_speak(store, user, persistence, { me: 'larry', shared: true, storage: device([raw]) }));
  });

  test('a read still running after the wait counts as saved (a slow database is not a missing board)', async function(assert) {
    var slow = { find_all: function() { return new RSVP.Promise(function() { }); } };
    assert.true(await saved_for_speak(store, user, persistence, { me: 'larry', storage: slow, wait_ms: 20 }));
  });
});

/* Every Speak Mode entry point, offline, with nothing to open (task log unit 2): where app-state's default landing
 * goes, per view and per person. `deps` stands in for the device (storage, whose database is open, the store). */
module('Unit | Utility | offline speak landing from app-state', function() {
  var tick = function() { return new Promise((r) => setTimeout(r, 30)); };
  var store = { peekRecord: function() { return null; }, push: function(doc) { return EmberObject.create(doc.data.attributes); } };
  var row = function(id, key) { return { data: { id: id, raw: { id: id, key: key, name: key, user_name: key.split('/')[0] } } }; };

  // `basic`: the viewer's view; `rows`: the device; `online`; `move_url`: the page changes while the device is read.
  function setup(opts) {
    opts = opts || {};
    var t = { moves: [], reads: 0, release: [] };
    var me = EmberObject.create({ id: '1_1', user_name: 'sue', preferences: { board_view_style: opts.basic ? 'classic' : 'modern' }, permissions: {} });
    t.me = me;
    t.student = EmberObject.create({ id: '1_2', user_name: 'kid', preferences: {}, permissions: { model: true } });
    t.router = EmberObject.create({ currentURL: '/sue', transitionTo: function() { t.moves.push(Array.prototype.slice.call(arguments)); } });
    t.appState = EmberObject.create({
      router: t.router, sessionUser: me, currentUser: me, effective_view_user: me,
      persistence: EmberObject.create({ online: !!opts.online, sync_log: [], board_verdicts: null })
    });
    t.deps = { store: store, me: 'sue', storage: { find_all: function() {
      t.reads++;
      if(opts.rows === 'hold') { return new RSVP.Promise(function(r) { t.release.push(r); }); }
      return RSVP.resolve(opts.rows || []);
    } } };
    return t;
  }

  test('online: declines, nothing read', async function(assert) {
    var t = setup({ online: true, rows: [row('1_9', 'sue/talk')] });
    assert.false(offlineSpeak.landing(t.appState, t.me, t.deps));
    await tick();
    assert.strictEqual(t.reads, 0);
    assert.deepEqual(t.moves, []);
  });

  test('Modern, the person, a board saved: their boards page (Boards on This Device)', async function(assert) {
    var t = setup({ rows: [row('1_9', 'sue/talk')] });
    assert.true(offlineSpeak.landing(t.appState, t.me, t.deps));
    await tick();
    assert.deepEqual(t.moves, [['user.boards', 'sue']]);
  });

  test('Modern, the person, nothing saved: the Always-Available Boards', async function(assert) {
    var t = setup({ rows: [] });
    assert.true(offlineSpeak.landing(t.appState, t.me, t.deps));
    await tick();
    assert.deepEqual(t.moves, [['offline_boards']]);
  });

  test('Basic, the person, a board saved: the home page\'s Boards tab (handed off, and asked of a dashboard already open)', async function(assert) {
    var t = setup({ basic: true, rows: [row('1_9', 'sue/talk')] });
    assert.true(offlineSpeak.landing(t.appState, t.me, t.deps));
    await tick();
    assert.strictEqual(t.appState.get('pending_index_nav'), 'boards');
    assert.strictEqual(t.appState.get('device_boards_tab_request'), 1);
    assert.deepEqual(t.moves, [['index']]);
  });

  test('Modern, a student the viewer models for, a board of theirs saved, on a trusted device: the student\'s boards page', async function(assert) {
    var t = setup({ rows: [row('1_8', 'kid/talk')] });
    t.me.set('preferences.device', { long_token: true }); // "Trust this Device" (utils/offline_shell.js device_trust)
    assert.true(offlineSpeak.landing(t.appState, t.student, t.deps));
    await tick();
    assert.deepEqual(t.moves, [['user.boards', 'kid']]);
  });

  test('Modern, the same student\'s board on a device not trusted: the Always-Available Boards (it would not open there)', async function(assert) {
    var t = setup({ rows: [row('1_8', 'kid/talk')] });
    assert.true(offlineSpeak.landing(t.appState, t.student, t.deps));
    await tick();
    assert.deepEqual(t.moves, [['offline_boards']]);
  });

  test('Modern, a student the viewer may not model for: the Always-Available Boards', async function(assert) {
    var t = setup({ rows: [row('1_8', 'kid/talk')] });
    t.me.set('preferences.device', { long_token: true });
    t.student.set('permissions', {});
    assert.true(offlineSpeak.landing(t.appState, t.student, t.deps));
    await tick();
    assert.deepEqual(t.moves, [['offline_boards']]);
  });

  test('Basic, a student: the Always-Available Boards, nothing read (Basic has no list of someone else\'s device boards)', async function(assert) {
    var t = setup({ basic: true, rows: [row('1_8', 'kid/talk')] });
    assert.true(offlineSpeak.landing(t.appState, t.student, t.deps));
    await tick();
    assert.strictEqual(t.reads, 0);
    assert.deepEqual(t.moves, [['offline_boards']]);
  });

  test('a second tap while the device is read lands once; a page changed meanwhile goes nowhere', async function(assert) {
    var t = setup({ rows: 'hold' });
    assert.true(offlineSpeak.landing(t.appState, t.me, t.deps));
    assert.true(offlineSpeak.landing(t.appState, t.me, t.deps));
    await tick();
    assert.strictEqual(t.reads, 1, 'one read');
    t.router.set('currentURL', '/elsewhere');
    t.release.forEach(function(r) { r([row('1_9', 'sue/talk')]); });
    await tick();
    assert.deepEqual(t.moves, [], 'the person went elsewhere');
  });
});
