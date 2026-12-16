import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import Service from '@ember/service';
import RSVP from 'rsvp';
import { run } from '@ember/runloop';
import { settled } from '@ember/test-helpers';
import { setupTest } from '../../helpers';
import AppState from 'frontend/services/app-state';
import modal from 'frontend/utils/modal';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';

/* Opening a board's editor by its web address (a load, not a tap) showed "Premium Membership
 * Required" to a premium user: the edit route's setupController runs the premium check
 * (routes/user/board-detail/edit.js) while `sessionUser` is still loading, and the check opens the
 * notice when there is no user (services/app-state.js#check_for_needing_purchase).
 *
 * The route now waits in afterModel, before the page is set up, for the signed-in user to load, up
 * to a limit. These run the REAL premium check with only modal.open stubbed, so a test that passes
 * also shows the expired and modeling-only outcomes are unchanged. */
var real_check = AppState.proto().check_for_needing_purchase;

function wait(ms) {
  return new RSVP.Promise(function(res) { setTimeout(res, ms); });
}

function premium() {
  return EmberObject.create({user_name: 'me', really_expired: false, modeling_only: false});
}

function track(promise) {
  var out = {done: false, value: undefined};
  out.promise = RSVP.resolve(promise).then(function(v) { out.done = true; out.value = v; return v; });
  return out;
}

module('Unit | Route | user/board-detail/edit waits for the signed-in user', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    var _this = this;
    this.owner.unregister('service:app-state');
    this.owner.register('service:app-state', Service.extend({
      sessionUser: null, modeling: false,
      check_for_needing_purchase: real_check
    }));
    this.appState = this.owner.lookup('service:app-state');
    this.owner.unregister('service:session');
    this.owner.register('service:session', Service.extend({isAuthenticated: true}));
    this.session = this.owner.lookup('service:session');
    this.owner.unregister('service:stashes');
    this.owner.register('service:stashes', Service.extend({
      get: function() { return null; }, persist: function() { }
    }));
    this.notices = [];
    this.answer = null;
    stub(modal, 'open', function(name, opts) {
      var notice = {name: name, opts: opts};
      notice.promise = new RSVP.Promise(function(res) { notice.close = res; });
      _this.notices.push(notice);
      return notice.promise;
    });
    this.route = this.owner.lookup('route:user/board-detail/edit');
    this.controller = EmberObject.create({
      served_from_device: false, served_stale: false,
      processButtons: function() { }
    });
    var controller = this.controller;
    this.route.controllerFor = function() { return controller; };
    this.model = EmberObject.create({key: 'me/board', id: '1_7'});
    this.open = function() {
      _this.route.setupController(EmberObject.create(), _this.model);
    };
  });

  hooks.afterEach(function() {
    restoreStubs();
  });

  test('a user that loads during the wait: no notice, and the editor opens', async function(assert) {
    var entry = track(this.route.afterModel(this.model));
    await wait(20);
    assert.false(entry.done, 'waits while the user is loading');
    this.appState.set('sessionUser', premium());
    await entry.promise;
    this.open();
    await settled();
    assert.strictEqual(this.notices.length, 0, 'no premium notice');
    assert.true(this.controller.get('edit_mode'), 'the editor opens');
  });

  test('the wait outlasts the 1.2 s default of the older wait helper', async function(assert) {
    var entry = track(this.route.afterModel(this.model));
    await wait(1400);
    assert.false(entry.done, 'still waiting after 1.4 s');
    this.appState.set('sessionUser', premium());
    await entry.promise;
    this.open();
    await settled();
    assert.strictEqual(this.notices.length, 0, 'no premium notice');
    assert.true(this.controller.get('edit_mode'), 'the editor opens');
  });

  test('no user by the limit: the notice opens as today, with the no-user reason', async function(assert) {
    this.route.set('session_user_wait_ms', 80);
    var entry = track(this.route.afterModel(this.model));
    await wait(40);
    assert.false(entry.done, 'no notice decision before the limit');
    await entry.promise;
    this.open();
    await wait(10);
    assert.strictEqual(this.notices.length, 1, 'one notice');
    assert.strictEqual(this.notices[0].name, 'premium-required');
    assert.strictEqual(this.notices[0].opts.reason, 'combo2-true.no-user', 'the no-user branch');
    this.notices[0].close();
    await settled();
    assert.true(this.controller.get('edit_mode'), 'closing it opens the editor, as today');
  });

  test('signed out: no wait', async function(assert) {
    this.session.set('isAuthenticated', false);
    this.route.set('session_user_wait_ms', 5000);
    var entry = track(this.route.afterModel(this.model));
    await wait(20);
    assert.true(entry.done, 'resolved at once');
  });

  test('a premium user already loaded: no wait, no notice', async function(assert) {
    this.appState.set('sessionUser', premium());
    this.route.set('session_user_wait_ms', 5000);
    var entry = track(this.route.afterModel(this.model));
    await wait(20);
    assert.true(entry.done, 'resolved at once');
    this.open();
    await settled();
    assert.strictEqual(this.notices.length, 0, 'no premium notice');
    assert.true(this.controller.get('edit_mode'), 'the editor opens');
  });

  test('a modeling-only user: the notice opens and the editor does not', async function(assert) {
    this.appState.set('sessionUser', EmberObject.create({user_name: 'me', really_expired: false, modeling_only: true}));
    await this.route.afterModel(this.model);
    this.open();
    await wait(10);
    assert.strictEqual(this.notices.length, 1, 'one notice');
    assert.strictEqual(this.notices[0].opts.reason, 'combo2-false.false.true', 'the modeling-only branch');
    this.notices[0].close();
    await settled();
    assert.notOk(this.controller.get('edit_mode'), 'still prevented');
  });

  test('an expired user: the notice opens, and closing it opens the editor as today', async function(assert) {
    this.appState.set('sessionUser', EmberObject.create({user_name: 'me', really_expired: true, modeling_only: false}));
    await this.route.afterModel(this.model);
    this.open();
    await wait(10);
    assert.strictEqual(this.notices.length, 1, 'one notice');
    assert.strictEqual(this.notices[0].opts.reason, 'combo2-false.true.false', 'the expired branch');
    this.notices[0].close();
    await settled();
    assert.true(this.controller.get('edit_mode'), 'reminded, not prevented');
  });

  test('a new wait replaces an unfinished one, and the route ending stops the wait', async function(assert) {
    this.route.set('session_user_wait_ms', 60000);
    this.route.afterModel(this.model);
    var first = this.route.get('_session_user_wait');
    var first_cancels = 0;
    var first_cancel = first.cancel;
    first.cancel = function() { first_cancels++; return first_cancel(); };
    var entry = track(this.route.afterModel(this.model));
    assert.strictEqual(first_cancels, 1, 'the earlier wait is stopped when the editor is entered again');
    var second = this.route.get('_session_user_wait');
    assert.notStrictEqual(second, first, 'a new wait');
    var second_cancels = 0;
    var second_cancel = second.cancel;
    second.cancel = function() { second_cancels++; return second_cancel(); };
    run(this.route, 'destroy');
    await settled();
    assert.strictEqual(second_cancels, 1, 'the route ending stops the wait');
    assert.true(entry.done, 'and the wait has ended');
  });
});
