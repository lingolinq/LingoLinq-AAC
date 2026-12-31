import QUnit from 'qunit';
import RSVP from 'rsvp';
import { setupTest } from 'frontend/tests/helpers';
import { settled } from '@ember/test-helpers';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';
import { standInGlobals } from 'frontend/tests/helpers/stand-in-globals';
import modal from 'frontend/utils/modal';
import { primePersistenceService, stubOnPersistence } from 'frontend/tests/helpers/persistence-stub';

/* ADDING OR REMOVING SOMEONE IS SENT ONCE (2026-12-31). People, Reports and Organizations put the add or removal on the
 * organization record and save it. It stayed there, and Settings saves the same record, so it went out again: after a
 * mistyped user name, Settings could not be saved until the page was reloaded. The real controllers share one real
 * record here, because the fault is in what the first page leaves for the next. */
QUnit.module('Integration | an organization add or removal is sent once', function(hooks) {
  setupTest(hooks);
  standInGlobals(hooks, {
    store: () => ({ findRecord: () => RSVP.resolve({ reload: () => RSVP.resolve({}) }) })
  });

  hooks.beforeEach(function() {
    const store = this.owner.lookup('service:store');
    this.org = store.push({ data: { id: '1_1', type: 'organization', attributes: { name: 'Test School', permissions: { view: true, edit: true, manage: true } } } });

    /* What each save of an organization sends. */
    this.sent = [];
    this.refusal = null;
    const save = (s, type, snapshot) => {
      this.sent.push(snapshot.attributes());
      if (this.refusal) { return RSVP.reject(this.refusal); }
      const reply = { organization: { id: snapshot.id || '1_2', name: snapshot.attr('name') } };
      return this.answered ? this.answered.promise.then(() => reply) : RSVP.resolve(reply);
    };
    stub(store.adapterFor('organization'), 'updateRecord', save);
    stub(store.adapterFor('organization'), 'createRecord', save);
    this.actions = () => this.sent.map((attributes) => attributes.management_action || null);

    this.errors = 0;
    stub(modal, 'error', () => { this.errors++; });
    stub(modal, 'success', () => {});
    stub(modal, 'open', () => RSVP.resolve(this.answer));
    primePersistenceService(this.owner);
    /* Only the reading is faked: really going offline starts the app's reconnect timers. */
    this.online = true;
    const service = this.owner.lookup('service:persistence');
    const real_get = service.get;
    stubOnPersistence('get', (key) => key === 'online' ? this.online : real_get.call(service, key));

    this.page = function(name) {
      const controller = this.owner.lookup('controller:' + name);
      if (name !== 'organizations') { controller.set('model', this.org); }
      ['refresh_users', 'refresh_managers', 'refresh_supervisors', 'refresh_evals', 'refresh_extras', 'refresh_orgs', 'get_report'].forEach((method) => {
        if (controller[method]) { stub(controller, method, () => {}); }
      });
      if (controller.router) { controller.set('router', { transitionTo: () => {} }); }
      return controller;
    };
    this.save_settings = async function() {
      const settings = this.page('organization/settings');
      settings.send('save');
      await settled();
      return settings.get('status');
    };
  });

  hooks.afterEach(function() { restoreStubs(); });

  QUnit.test('after a mistyped name is refused on People, Settings can be saved', async function(assert) {
    const people = this.page('organization/people');
    people.set('user_user_name', 'nobody');
    this.refusal = { errors: ['user management action failed: invalid user, nobody'] };
    people.send('management_action', 'add_user');
    await settled();
    assert.strictEqual(this.sent.length, 1);
    this.refusal = null;
    assert.strictEqual(await this.save_settings(), null, 'saved, with no error shown');
    assert.deepEqual(this.actions(), ['add_user-nobody', null]);
  });

  QUnit.test('premium symbols added on People are not added again by Settings', async function(assert) {
    const people = this.page('organization/people');
    people.set('extras_user_name', 'sam');
    people.send('management_action', 'add_extras');
    await settled();
    this.org.rollbackAttributes(); // goes back to the saved copy, which must not hold the add either
    await this.save_settings();
    await this.save_settings();
    assert.deepEqual(this.actions(), ['add_extras-sam', null, null]);
  });

  QUnit.test('Settings saved while an add is still on its way does not send the add too', async function(assert) {
    const people = this.page('organization/people');
    people.set('extras_user_name', 'sam');
    this.answered = RSVP.defer(); // a slow connection
    people.send('management_action', 'add_extras');
    this.page('organization/settings').send('save');
    this.answered.resolve();
    await settled();
    assert.deepEqual(this.actions(), ['add_extras-sam', null]);
  });

  QUnit.test('the home board chosen for one person is not kept for the next save', async function(assert) {
    const people = this.page('organization/people');
    this.refusal = { errors: ['no licenses available'] };
    people.send('management_action', 'add_user', 'sam', true, 'example/board', 'original');
    await settled();
    assert.strictEqual(this.errors, 1, 'the person is told');
    this.refusal = null;
    await this.save_settings();
    assert.deepEqual(this.sent.map((attributes) => attributes.assignment_action || null), ['copy_board:example/board:original', null]);
  });

  QUnit.test('a removal on People takes the birth date with it, once', async function(assert) {
    this.answer = { confirmed: true, offboarding_birth_month: '4', offboarding_birth_year: '2015' };
    const people = this.page('organization/people');
    people.send('management_action', 'remove_user', 'sam');
    await settled();
    await this.save_settings();
    assert.deepEqual(this.actions(), ['remove_user-sam', null]);
    assert.deepEqual(this.sent.map((attributes) => attributes.offboarding_birth_year || null), [2015, null]);
  });

  QUnit.test('a removal on Reports takes the birth date with it, once', async function(assert) {
    this.answer = { confirmed: true, offboarding_birth_month: '4', offboarding_birth_year: '2015' };
    const reports = this.page('organization/reports');
    reports.set('current_report', 'all_users');
    reports.send('remove_report_user', { user_name: 'sam' });
    await settled();
    await this.save_settings();
    assert.deepEqual(this.actions(), ['remove_user-sam', null]);
    assert.deepEqual(this.sent.map((attributes) => attributes.offboarding_birth_year || null), [2015, null]);
  });

  QUnit.test('the first manager of a new organization is added once', async function(assert) {
    const organizations = this.page('organizations');
    organizations.reopen({ has_admin_access: true });
    organizations.setProperties({ org_org_name: 'New School', org_user_name: 'ana', org_jurisdiction: 'US' });
    organizations.send('add_org');
    await settled();
    this.org = this.owner.lookup('service:store').peekRecord('organization', '1_2');
    await this.save_settings();
    assert.deepEqual(this.actions(), [null, 'add_manager-ana', null]);
  });

  for (const page of ['people', 'reports']) {
    QUnit.test('with no connection a removal on ' + page + ' is refused out loud, not dropped', async function(assert) {
      this.answer = { confirmed: true, offboarding_birth_month: '4', offboarding_birth_year: '2015' };
      const controller = this.page('organization/' + page);
      this.online = false;
      if (page === 'people') {
        controller.send('management_action', 'remove_user', 'sam');
      } else {
        controller.set('current_report', 'all_users');
        controller.send('remove_report_user', { user_name: 'sam' });
      }
      await settled();
      assert.strictEqual(this.sent.length, 0, 'no sync ever sends an organization');
      assert.strictEqual(this.errors, 1, 'the person is told');
      this.online = true;
      await this.save_settings();
      assert.deepEqual(this.sent.map((attributes) => [attributes.management_action || null, attributes.offboarding_birth_year || null]), [[null, null]]);
    });
  }
});
