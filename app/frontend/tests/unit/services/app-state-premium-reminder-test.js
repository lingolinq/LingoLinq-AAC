import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { setupTest } from '../../helpers';
import { settled } from '@ember/test-helpers';
import modal from 'frontend/utils/modal';
import sync from 'frontend/utils/sync';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';

/* An unpaid account sees the "Premium Membership Required" pop-up before Speak Mode. It is a reminder:
 * closing it opens Speak Mode. Leaving it any other way (its link to the subscription page, another
 * pop-up) does not. The modal code is the real one, so each result is what the app really gets. */
module('Unit | Service | app-state premium reminder before Speak Mode', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    this.svc = this.owner.lookup('service:app-state');
    this.stashes = this.owner.lookup('service:stashes');
    this.modalService = this.owner.lookup('service:modal');
    this.savedRoot = this.stashes.get('root_board_state');
    this.savedMode = this.stashes.get('current_mode');
    this.savedRoute = modal.route;
    modal.setup(this.svc); // the modal code finds this app's modal service through its owner
    ['flash', 'warning', 'notice', 'error', 'success'].forEach(function(kind) { stub(modal, kind, function() { }); });
    this.stashes.persist('current_mode', 'default');
    stub(sync, 'send_update', function() { });
    var reminders = this.reminders = [];
    var real_open = modal.open;
    stub(modal, 'open', function(name) {
      if(name == 'premium-required') { reminders.push(name); }
      return real_open.apply(modal, arguments);
    });
    var visited = this.visited = [];
    stub(this.svc, 'transitionToBoardForCurrentUiStyle', function(router, key) { visited.push(key); });
    this.sign_in = function(attrs) {
      var user = EmberObject.create(Object.assign({
        id: '1_1', user_name: 'example', preferences: { home_board: { id: '1_2', key: 'example/home' }, device: {} },
        reload: function() { return RSVP.resolve(this); }, save: function() { return RSVP.resolve(this); }
      }, attrs));
      this.svc.set('sessionUser', user);
      this.svc.set('currentBoardState', { id: '1_2', key: 'example/home' });
    };
    this.reminder_showing = function() { return this.modalService.get('currentTemplate') == 'premium-required'; };
  });

  hooks.afterEach(async function() {
    modal.close();
    await settled();
    restoreStubs();
    modal.route = this.savedRoute;
    this.stashes.persist('current_mode', this.savedMode);
    this.stashes.persist('root_board_state', this.savedRoot);
  });

  var accounts = {
    'an expired communicator': { expired: true },
    'a modeling-only supporter': { supporter_role: true, modeling_only: true }
  };
  var paths = {
    'home_in_speak_mode': function(svc) { svc.home_in_speak_mode(); },
    'toggle_mode': function(svc) { svc.toggle_mode('speak', { override_state: { id: '1_2', key: 'example/home' } }); }
  };

  Object.keys(accounts).forEach(function(who) {
    Object.keys(paths).forEach(function(path) {
      test(path + ': closing the reminder opens Speak Mode for ' + who, async function(assert) {
        this.sign_in(accounts[who]);
        paths[path](this.svc);
        assert.true(this.reminder_showing(), 'the reminder is up');
        assert.false(this.svc.get('speak_mode'), 'and Speak Mode waits for it');
        modal.close(true); // what its X and Okay buttons do
        await settled();
        assert.true(this.svc.get('speak_mode'), 'Speak Mode opened');
        assert.strictEqual(this.reminders.length, 1, 'the reminder came up once');
        assert.deepEqual(this.visited, path == 'home_in_speak_mode' ? ['example/home'] : [], 'only the home path navigates');
        assert.strictEqual((this.stashes.get('root_board_state') || {}).key, 'example/home', 'Home is the right board');
      });
    });
  });

  Object.keys(paths).forEach(function(path) {
    test(path + ': following a link out of the reminder does not open Speak Mode', async function(assert) {
      this.sign_in({ expired: true });
      paths[path](this.svc);
      modal.close(); // what a route change does
      await settled();
      assert.false(this.svc.get('speak_mode'));
      assert.deepEqual(this.visited, []);
    });

    test(path + ': another pop-up taking its place does not open Speak Mode', async function(assert) {
      this.sign_in({ expired: true });
      paths[path](this.svc);
      modal.open('support');
      await settled();
      assert.false(this.svc.get('speak_mode'));
      assert.deepEqual(this.visited, []);
    });
  });

  test('a paid account goes straight into Speak Mode', async function(assert) {
    this.sign_in({});
    this.svc.home_in_speak_mode();
    await settled();
    assert.true(this.svc.get('speak_mode'));
    assert.strictEqual(this.reminders.length, 0);
  });
});
