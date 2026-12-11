import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import Service from '@ember/service';
import RSVP from 'rsvp';
import { settled } from '@ember/test-helpers';
import { setupTest } from 'frontend/tests/helpers';
import { standInGlobals } from 'frontend/tests/helpers/stand-in-globals';
import modal from 'frontend/utils/modal';

/* After you change your own password, the app asks whether to sign out your other devices. It never
 * does it unasked, and it never asks about anybody else's account. */
module('Unit | Controller | user/edit | sign out other devices', function(hooks) {
  setupTest(hooks);
  standInGlobals(hooks, {
    persistence: () => EmberObject.create({ online: true, ajax() { return RSVP.resolve({}); } })
  });

  hooks.beforeEach(function() {
    const test = this;
    test.opened = [];
    test.went = [];
    test.save = () => RSVP.resolve();
    test.real_open = modal.open;
    test.real_error = modal.error;
    modal.error = function() {};
    test.closing = () => RSVP.resolve();
    modal.open = function(name) { test.opened.push(name); return test.closing(); };

    test.page = function(opts) {
      opts = opts || {};
      const me = EmberObject.create({ id: '1_3', global_id: '1_3' });
      test.owner.unregister('service:app-state');
      test.owner.register('service:app-state', Service.extend({ sessionUser: me }));
      test.owner.unregister('service:session');
      test.owner.register('service:session', Service.extend({ as_user_id: opts.as_user_id || null }));
      test.owner.unregister('service:router');
      test.owner.register('service:router', Service.extend({ transitionTo(route) { test.went.push(route); } }));
      const user = EmberObject.extend({
        check_integrations() {},
        save() { return test.save().then(() => this); }
      }).create({ id: opts.id || '1_3', global_id: opts.id || '1_3', user_name: 'fred', preferences: { progress: {} }, password: opts.password });
      const controller = test.owner.lookup('controller:user/edit');
      controller.set('model', user);
      return controller;
    };
  });

  hooks.afterEach(function() {
    modal.open = this.real_open;
    modal.error = this.real_error;
  });

  test('asks after your own password change, then carries on', async function(assert) {
    this.page({ password: 'new password' }).send('saveProfile');
    await settled();
    assert.deepEqual(this.opened, ['sign-out-devices']);
    assert.deepEqual(this.went, ['user'], 'goes on to the account page when it is closed');
  });

  test('Escape, which rejects, carries on too', async function(assert) {
    this.closing = () => RSVP.reject();
    this.page({ password: 'new password' }).send('saveProfile');
    await settled();
    assert.deepEqual(this.went, ['user']);
  });

  test('the sign-in code still opens afterwards when that is what was saved for', async function(assert) {
    this.page({ password: 'new password' }).send('saveProfile', 'qr');
    await settled();
    assert.deepEqual(this.opened, ['sign-out-devices', 'modals/valet-mode']);
  });

  test('does not ask when the password was not changed', async function(assert) {
    this.page({}).send('saveProfile');
    await settled();
    assert.deepEqual(this.opened, []);
    assert.deepEqual(this.went, ['user']);
  });

  test('does not ask when the save fails', async function(assert) {
    this.save = () => RSVP.reject({});
    this.page({ password: 'new password' }).send('saveProfile');
    await settled();
    assert.deepEqual(this.opened, []);
  });

  test('does not ask about another person\'s account', async function(assert) {
    this.page({ password: 'new password', id: '1_9' }).send('saveProfile');
    await settled();
    assert.deepEqual(this.opened, []);
    assert.deepEqual(this.went, ['user'], 'the save itself carries on');
  });

  test('does not ask while acting as someone', async function(assert) {
    this.page({ password: 'new password', as_user_id: '1_3' }).send('saveProfile');
    await settled();
    assert.deepEqual(this.opened, []);
    assert.deepEqual(this.went, ['user'], 'the save itself carries on');
  });
});

module('Unit | Controller | user/edit | sign out other devices, offline', function(hooks) {
  setupTest(hooks);
  standInGlobals(hooks, {
    persistence: () => EmberObject.create({ online: false, ajax() { return RSVP.resolve({}); } })
  });

  test('does not ask: the new password has not reached the server yet', async function(assert) {
    assert.expect(2);
    const opened = [], open = modal.open;
    modal.open = function(name) { opened.push(name); return RSVP.resolve(); };
    try {
      const me = EmberObject.create({ id: '1_3', global_id: '1_3' });
      this.owner.unregister('service:app-state');
      this.owner.register('service:app-state', Service.extend({ sessionUser: me }));
      this.owner.unregister('service:session');
      this.owner.register('service:session', Service.extend({ as_user_id: null }));
      const went = [];
      this.owner.unregister('service:router');
      this.owner.register('service:router', Service.extend({ transitionTo(route) { went.push(route); } }));
      const controller = this.owner.lookup('controller:user/edit');
      controller.set('model', EmberObject.extend({
        check_integrations() {}, save() { return RSVP.resolve(this); }
      }).create({ id: '1_3', global_id: '1_3', user_name: 'fred', preferences: { progress: {} }, password: 'new password' }));
      controller.send('saveProfile');
      await settled();
      assert.deepEqual(opened, []);
      assert.deepEqual(went, ['user']);
    } finally {
      modal.open = open;
    }
  });
});
