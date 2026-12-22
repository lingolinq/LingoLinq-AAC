import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import Service from '@ember/service';
import RSVP from 'rsvp';
import { setupTest } from '../../helpers';

/* Offline, no home board: Speak opens the boards saved on this device, or the Always-Available Boards when none are
 * (Traci, 2026-12-01, option B; docs/task-management/2026-12-01_offline-speak-no-home-board.md). Basic's Speak tile
 * (components/dashboard/classic-view.hbs `homeInSpeakMode`) used to show "You haven't selected a home board yet." and
 * stay put; Modern's Speak card (`go('speak')`) used to open the boards page even with nothing saved on the device.
 * Online, both are unchanged. */
module('Unit | Component | dashboard offline speak with no home board', function(hooks) {
  setupTest(hooks);

  var USER = 'speak_nohome_test'; // no session-history last board under this name
  var saved_row = function() { return { data: { id: '1_7', raw: { id: '1_7', key: USER + '/talk', name: 'Talk', user_name: USER } } }; };

  // `rows` is what the device holds (an array, 'fail' for a read that throws, or 'hold' for a read the test releases);
  // `online`, `db_user` (whose device database is open) and `basic` (Basic's component, else Modern's).
  function setup(context, opts) {
    opts = opts || {};
    var t = { warned: 0, speak_calls: [], moves: [], reads: 0, release: [] };
    var user = EmberObject.create({ user_name: USER, preferences: {}, stats: {}, supervisees: [] });
    context.owner.unregister('service:app-state');
    context.owner.register('service:app-state', Service.extend({
      currentUser: user,
      sessionUser: user,
      feature_flags: {},
      // The contract of services/app-state.js home_in_speak_mode for a person with nothing to open (tested in
      // tests/utils/app_state-test.js): `when_no_board` is asked first, and the message shows unless it took the tap.
      home_in_speak_mode: function(o) {
        t.speak_calls.push(o);
        if(o && o.when_no_board && o.when_no_board(user)) { return; }
        t.warned++;
      }
    }));
    context.owner.unregister('service:persistence');
    context.owner.register('service:persistence', Service.extend({
      online: !!opts.online, sync_log: [], board_verdicts: null, find_recent: function() { return RSVP.resolve([]); }
    }));
    context.owner.unregister('service:stashes');
    context.owner.register('service:stashes', Service.extend({ get: function() { return null; }, persist: function() {} }));
    var router = { transitionTo: function() { t.moves.push(Array.prototype.slice.call(arguments)); return RSVP.resolve(); } };
    var name = opts.basic ? 'component:dashboard/classic-view' : 'component:dashboard/authenticated-view';
    var c = context.owner.factoryFor(name).create({ router: router, model: EmberObject.create({ id: '9', load_word_activities: function() {} }) });
    c.device_db_user = function() { return opts.db_user === undefined ? USER : opts.db_user; };
    c.set('device_storage', { find_all: function() {
      t.reads++;
      if(opts.rows === 'fail') { return RSVP.reject(new Error('closing')); }
      if(opts.rows === 'hold') { return new RSVP.Promise(function(r) { t.release.push(r); }); }
      return RSVP.resolve(opts.rows || []);
    } });
    t.c = c;
    return t;
  }
  var tick = function() { return new Promise((r) => setTimeout(r, 30)); };
  var tap = function(t, basic) { if(basic) { t.c.send('homeInSpeakMode'); } else { t.c.send('go', 'speak'); } };

  // ---- Basic: the Speak tile ----

  test('Basic, offline, a board saved on the device: the Boards tab (Boards on This Device), no message', async function(assert) {
    var t = setup(this, { basic: true, rows: [saved_row()] });
    tap(t, true);
    await tick();
    assert.strictEqual(t.warned, 0, 'no "no home board" message');
    assert.strictEqual(t.c.get('index_nav_state'), 'boards');
    assert.deepEqual(t.moves, [], 'stays on the home page');
  });

  test('Basic, offline, nothing saved on the device: the Always-Available Boards', async function(assert) {
    var t = setup(this, { basic: true, rows: [] });
    tap(t, true);
    await tick();
    assert.strictEqual(t.warned, 0);
    assert.deepEqual(t.moves, [['offline_boards']]);
    assert.notEqual(t.c.get('index_nav_state'), 'boards');
  });

  test('Basic, offline, a device read that fails: the Always-Available Boards', async function(assert) {
    var t = setup(this, { basic: true, rows: 'fail' });
    tap(t, true);
    await tick();
    assert.strictEqual(t.warned, 0);
    assert.deepEqual(t.moves, [['offline_boards']]);
  });

  test('Basic, offline, the open device database is not this person\'s: the Always-Available Boards, nothing read', async function(assert) {
    var t = setup(this, { basic: true, rows: [saved_row()], db_user: 'someone_else' });
    tap(t, true);
    await tick();
    assert.strictEqual(t.reads, 0);
    assert.strictEqual(t.warned, 0);
    assert.deepEqual(t.moves, [['offline_boards']]);
  });

  test('Basic, offline: a second tap while the device is read does not land twice', async function(assert) {
    var t = setup(this, { basic: true, rows: 'hold' });
    tap(t, true);
    tap(t, true);
    await tick();
    assert.strictEqual(t.reads, 1, 'one read');
    t.release.forEach(function(r) { r([]); });
    await tick();
    assert.deepEqual(t.moves, [['offline_boards']], 'one landing');
    assert.strictEqual(t.warned, 0);
  });

  test('Basic, offline: the home page left before the read finished goes nowhere', async function(assert) {
    var t = setup(this, { basic: true, rows: 'hold' });
    tap(t, true);
    await tick();
    t.c.destroy();
    t.release.forEach(function(r) { r([]); });
    await tick();
    assert.deepEqual(t.moves, []);
  });

  test('Basic, online: the message as before, and the device is not read', async function(assert) {
    var t = setup(this, { basic: true, online: true, rows: [saved_row()] });
    tap(t, true);
    await tick();
    assert.strictEqual(t.warned, 1);
    assert.strictEqual(t.reads, 0);
    assert.deepEqual(t.moves, []);
    assert.notEqual(t.c.get('index_nav_state'), 'boards');
  });

  // ---- Modern: the Speak card ----

  test('Modern, offline, a board saved on the device: the boards page (Boards on This Device)', async function(assert) {
    var t = setup(this, { rows: [saved_row()] });
    tap(t, false);
    await tick();
    assert.strictEqual(t.reads, 1, 'the device was read');
    assert.deepEqual(t.moves, [['user.boards', USER]]);
  });

  test('Modern, offline, nothing saved on the device: the Always-Available Boards', async function(assert) {
    var t = setup(this, { rows: [] });
    tap(t, false);
    await tick();
    assert.deepEqual(t.moves, [['offline_boards']]);
  });

  test('Modern, online: the boards page as before, and the device is not read', async function(assert) {
    var t = setup(this, { online: true, rows: [] });
    tap(t, false);
    await tick();
    assert.strictEqual(t.reads, 0);
    assert.deepEqual(t.moves, [['user.boards', USER]]);
  });

  // Unit 2: a Speak Mode control outside the dashboard (top bar, Speak menu) lands a Basic person on this page's Boards
  // tab through the tab handoff; an open dashboard is asked through app-state's request counter.
  test('Basic, already open: a Boards-tab request from app-state switches to the Boards tab and takes the handoff', async function(assert) {
    var t = setup(this, { basic: true, rows: [saved_row()] });
    t.c.set('appState.pending_index_nav', 'boards');
    t.c.set('appState.device_boards_tab_request', 1);
    await tick();
    assert.strictEqual(t.c.get('index_nav_state'), 'boards');
    assert.notOk(t.c.get('appState.pending_index_nav'), 'the handoff is taken, so it cannot reopen the tab later');
  });
});
