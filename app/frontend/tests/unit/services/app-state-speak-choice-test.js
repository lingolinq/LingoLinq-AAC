import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { settled } from '@ember/test-helpers';
import { setupTest } from '../../helpers';
import { utteranceRefreshPending, waitForUtteranceRefresh } from '../../helpers/utterance-refresh';
import LingoLinq from 'frontend/app';
import modal from 'frontend/utils/modal';
import sync from 'frontend/utils/sync';
import { leave_unsaved_board } from 'frontend/utils/board_device_copy';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';

/* "Speak as" and "Model for" last as long as the Speak Mode they were picked for. A choice that outlives it makes the
 * person's own boards speak, and log, as the communicator. Opening and closing the board editor is not leaving. */
module('Unit | Service | app-state whom Speak Mode is for', function(hooks) {
  setupTest(hooks);
  hooks.afterEach(function() { if(utteranceRefreshPending()) { return waitForUtteranceRefresh(); } });

  function user(id, name) {
    return EmberObject.create({ id: id, user_name: name, preferences: {}, fresh: true, reload: function() { return RSVP.resolve(this); } });
  }

  hooks.beforeEach(function() {
    var svc = this.svc = this.owner.lookup('service:app-state');
    var stashes = this.stashes = this.owner.lookup('service:stashes');
    this.savedMode = stashes.get('current_mode');
    ['flash', 'warning', 'notice', 'error', 'success', 'close'].forEach(function(kind) { stub(modal, kind, function() { }); });
    stub(modal, 'open', function() { return RSVP.resolve(); });
    stub(svc, 'check_for_board_readiness', function() { }); // polls for a drawn board
    var slp = this.slp = user('1_1', 'sarah');
    var kiddo = this.kiddo = user('1_2', 'aiden');
    this.choose = function(as) {
      svc.set('speakModeUser', as == 'model' ? null : kiddo);
      svc.set('referenced_speak_mode_user', kiddo);
      stashes.persist('speak_mode_user_id', as == 'model' ? null : '1_2');
      stashes.persist('referenced_speak_mode_user_id', '1_2');
    };
    this.speak = function(as) {
      this.choose(as);
      stashes.set('current_mode', 'speak');
      svc.set('currentBoardState', { id: '1_9', key: 'aiden/home' });
    };
    this.go = function(to, from) { svc.global_transition({ to_route: to, from_route: from || 'user.home', from_params: [] }); };
    this.arrive = function() { svc.finish_global_transition(); };
    this.held = function() {
      return [svc.get('speakModeUser.id') || null, svc.get('referenced_speak_mode_user.id') || null,
        stashes.get('speak_mode_user_id') || null, stashes.get('referenced_speak_mode_user_id') || null];
    };
    svc.set('sessionUser', slp);
    this.nobody = [null, null, null, null];
    this.speaking_as = ['1_2', '1_2', '1_2', '1_2'];
    this.modeling_for = [null, '1_2', null, '1_2'];
  });

  hooks.afterEach(async function() {
    await settled();
    this.svc.set('speakModeUser', null);
    this.svc.set('referenced_speak_mode_user', null);
    this.svc.set('currentBoardState', null);
    this.stashes.persist('speak_mode_user_id', null);
    this.stashes.persist('referenced_speak_mode_user_id', null);
    this.stashes.persist('root_board_state', null);
    this.stashes.persist('temporary_root_board_state', null);
    this.stashes.set('current_mode', this.savedMode);
    restoreStubs();
  });

  test('after leaving Speak Mode, your own board speaks as you', function(assert) {
    this.speak();
    assert.strictEqual(this.svc.get('currentUser.id'), '1_2', 'speaking as the communicator');
    this.svc.toggle_mode('speak');
    assert.deepEqual(this.held(), this.nobody, 'nobody is chosen any more');
    this.stashes.set('current_mode', 'speak'); // the Modern board page turns it on by itself
    this.svc.set('currentBoardState', { id: '1_8', key: 'sarah/home' });
    assert.strictEqual(this.svc.get('currentUser.id'), '1_1', 'speaking as yourself');
  });

  ['speak', 'model'].forEach(function(as) {
    test('closing the board editor goes back to the same session: ' + as, async function(assert) {
      this.speak(as);
      this.stashes.set('current_mode', 'edit');
      stub(this.svc, 'assert_source', function() { return RSVP.resolve(EmberObject.create({ key: 'sarah/board', permissions: { edit: true } })); });
      var modes = [], stashes = this.stashes, persist = stashes.persist;
      stub(stashes, 'persist', function(key, val) { if(key == 'current_mode') { modes.push(val); } return persist.apply(stashes, arguments); });
      this.go('user.board-detail.index', 'user.board-detail.edit');
      await settled();
      assert.deepEqual(modes, ['default'], 'the editor closes through normal mode, as it does in the app');
      stashes.persist('current_mode', 'speak'); // routes/user/board-detail/edit.js resetController
      this.arrive();
      await settled();
      assert.deepEqual(this.held(), as == 'model' ? this.modeling_for : this.speaking_as);
      this.svc.toggle_mode('speak');
      assert.deepEqual(this.held(), this.nobody, 'and leaving that session still ends it');
    });
  });

  test('a board that fails to load in the middle of a session does not end it', function(assert) {
    this.speak();
    this.svc.set('currentBoardState', null); // routes/application.js error action
    assert.deepEqual(this.held(), this.speaking_as);
    this.svc.set('currentBoardState', { id: '1_9', key: 'aiden/home' }); // Back
    assert.strictEqual(this.svc.get('currentUser.id'), '1_2', 'still speaking as the communicator');
  });

  test('leaving ends the follows of the person spoken for, not your own', function(assert) {
    var svc = this.svc, rooms = [];
    stub(sync, 'end_follows', function() { rooms.push(svc.get('referenced_user.id') || svc.get('currentUser.id')); });
    this.speak();
    var before = svc.get('referenced_user.id');
    svc.toggle_mode('speak');
    assert.strictEqual(before, '1_2');
    assert.ok(rooms.length > 0);
    assert.strictEqual(rooms[0], '1_2', 'their followers are told first');
  });

  test('leaving the board editor for another page ends the session', async function(assert) {
    this.speak();
    this.stashes.set('current_mode', 'edit');
    stub(this.svc, 'assert_source', function() { return RSVP.resolve(EmberObject.create({ key: 'sarah/board', permissions: { edit: true } })); });
    this.go('user.home', 'user.board-detail.edit');
    await settled();
    this.arrive();
    await settled();
    assert.deepEqual(this.held(), this.nobody);
  });

  ['speak', 'model'].forEach(function(as) {
    test('a choice whose Speak Mode never opened ends on the next page that is not a board: ' + as, async function(assert) {
      this.choose(as); // e.g. the premium pop-up was left by its link, or the board did not load
      this.go('user.subscription');
      this.arrive();
      await settled();
      assert.deepEqual(this.held(), this.nobody);
    });
  });

  ['user.board-detail.index', 'user.board-alt.index', 'board.index'].forEach(function(route) {
    test('arriving on the chosen person\'s board keeps the choice: ' + route, async function(assert) {
      this.choose();
      this.go(route);
      this.arrive();
      await settled();
      assert.deepEqual(this.held(), this.speaking_as);
    });
  });

  test('a page that finishes after someone was picked does not undo the pick', async function(assert) {
    var kiddo = this.kiddo;
    stub(LingoLinq.store, 'findRecord', function() { return RSVP.resolve(kiddo); });
    stub(this.svc, 'home_in_speak_mode', function() { }); // waiting, e.g. on the premium pop-up
    this.go('user.home');
    this.svc.set_speak_mode_user('1_2', true, false);
    await settled();
    this.arrive();
    await settled();
    assert.deepEqual(this.held(), this.speaking_as);
  });

  [['default', 'nobody'], ['speak', 'speaking_as'], ['edit', 'speaking_as']].forEach(function(row) {
    test('at start, a stored choice comes back only into Speak Mode or the editor: ' + row[0], async function(assert) {
      var kiddo = this.kiddo;
      stub(LingoLinq.store, 'findRecord', function() { return RSVP.resolve(kiddo); });
      this.choose();
      this.svc.set('speakModeUser', null);
      this.svc.set('referenced_speak_mode_user', null);
      this.stashes.set('current_mode', row[0]);
      this.svc.restore_speak_choice();
      await settled();
      assert.deepEqual(this.held(), this[row[1]]);
    });
  });

  test('at start, a choice that ended while its person was loading does not come back', async function(assert) {
    var loading = RSVP.defer();
    stub(LingoLinq.store, 'findRecord', function() { return loading.promise; });
    this.choose();
    this.svc.set('speakModeUser', null);
    this.svc.set('referenced_speak_mode_user', null);
    this.stashes.set('current_mode', 'speak');
    this.svc.restore_speak_choice();
    this.go('user.home');
    this.arrive();
    loading.resolve(this.kiddo);
    await settled();
    assert.deepEqual(this.held(), this.nobody);
  });

  test('Speak Mode opened for yourself at sign-in ends a stored choice', async function(assert) {
    this.choose();
    this.slp.set('preferences', { home_board: { id: '1_8', key: 'sarah/home' } });
    stub(this.svc, 'transitionToBoardForCurrentUiStyle', function() { });
    this.svc.home_in_speak_mode({ user: this.slp }); // routes/index.js
    await settled();
    assert.deepEqual(this.held(), this.nobody);
  });

  // The error page is on the board's own address, so arriving there keeps the choice (Try Again). Its Home button must not
  // open the supporter's own board as the communicator.
  ['speak', 'model'].forEach(function(as) {
    [['their home board failed: your own home, as yourself', 'home', ['sarah', 'home'], 'nobody'],
      ['another board failed: their home, the same session', 'food', ['aiden', 'home'], null]].forEach(function(row) {
      test('Go to Home Board when ' + row[0] + ': ' + as, function(assert) {
        var moved = [], held = row[3] || (as == 'model' ? 'modeling_for' : 'speaking_as');
        this.slp.set('preferences', { home_board: { id: '1_8', key: 'sarah/home' } });
        this.kiddo.set('preferences', { home_board: { id: '1_9', key: 'aiden/home' } });
        this.choose(as);
        this.stashes.set('current_mode', 'speak');
        this.svc.set('currentBoardState', null);
        this.stashes.persist('root_board_state', { id: '1_9', key: 'aiden/home' }); // toggle_mode, when they were picked
        var controller = this.owner.lookup('controller:user/board-detail');
        stub(controller.get('router'), 'transitionTo', function(route, user_name, boardname) { moved.push([user_name, boardname]); });
        controller.setProperties({ user: this.kiddo, boardname: '', model: { error: true, boardname: row[1] } });
        controller.send('go_home');
        assert.deepEqual(moved, [row[2]]);
        assert.deepEqual(this.held(), this[held]);
        assert.strictEqual(this.stashes.get('root_board_state.key'), row[2].join('/'), 'where Home goes from now on');
      });
    });
  });

  test('Go to Home Board while the person is still loading after a reload: as yourself', async function(assert) {
    var loading = RSVP.defer();
    stub(LingoLinq.store, 'findRecord', function() { return loading.promise; });
    this.choose();
    this.svc.set('speakModeUser', null);
    this.svc.set('referenced_speak_mode_user', null);
    this.stashes.set('current_mode', 'speak');
    this.svc.restore_speak_choice();
    assert.strictEqual(this.svc.home_from_failed_board('aiden/home'), null);
    loading.resolve(this.kiddo);
    await settled();
    assert.deepEqual(this.held(), this.nobody);
  });

  function sent_home(t) {
    var raw = { id: '1_8', key: 'sarah/home', buttons: [] }, moved = [];
    t.slp.set('preferences', { home_board: { id: '1_8', key: 'sarah/home' } });
    return leave_unsaved_board({ replaceWith: function(route, user_name, boardname) { moved.push([user_name, boardname]); } }, t.svc,
      { find: function() { return RSVP.resolve(raw); } }, { peek: function() { return raw; } }, 'aiden/home').then(function() { return moved; });
  }

  test('sent to your own board because theirs is not on this device: as yourself', async function(assert) {
    this.speak();
    this.stashes.persist('root_board_state', { id: '1_9', key: 'aiden/home' });
    this.stashes.persist('temporary_root_board_state', { id: '1_7', key: 'aiden/food' });
    assert.deepEqual(await sent_home(this), [['sarah', 'home']]);
    assert.deepEqual(this.held(), this.nobody);
    assert.strictEqual(this.stashes.get('root_board_state.key'), 'sarah/home', 'Home does not open their board as you');
    assert.notOk(this.stashes.get('temporary_root_board_state'));
  });

  test('sent to your own board with nobody picked: modeling for yourself goes on', async function(assert) {
    this.stashes.set('current_mode', 'speak');
    this.svc.set('currentBoardState', { id: '1_7', key: 'sarah/food' });
    this.svc.set('modeling_for_self', true);
    this.stashes.persist('root_board_state', { id: '1_6', key: 'sarah/school' });
    await sent_home(this);
    assert.true(this.svc.get('modeling_for_self'));
    assert.strictEqual(this.stashes.get('root_board_state.key'), 'sarah/school');
    this.svc.set('modeling_for_self', null);
  });
});
