import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import { setupTest } from '../../helpers';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';
import modal from 'frontend/utils/modal';

module('Unit | Model | organization invitation decisions', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    const store = this.owner.lookup('service:store');
    const payload = { user: {
      id: '1_52', user_name: 'testaccount', preferences: {}, organizations: [],
      seat_invitations: [
        { id: '1_90', name: 'Test School', sponsored: true, pending: true, invitation_id: 'first' },
        { id: '1_23', name: 'Test Team', sponsored: true, pending: true, invitation_id: 'second' }
      ]
    } };
    store.push(store.serializerFor('user').normalizeSingleResponse(store, store.modelFor('user'), payload, '1_52', 'findRecord'));
    const user = this.user = store.peekRecord('user', '1_52');
    const state = this.state = { requests: [], reloads: 0, successes: 0, errors: 0, result: { success: true } };
    stub(this.owner.lookup('service:persistence'), 'ajax', function(url, options) {
      state.requests.push({ url, type: options.type, data: options.data });
      return Promise.resolve(state.result);
    });
    stub(user, 'reload', function() {
      state.reloads++;
      user.set('seat_invitations', user.get('seat_invitations').slice(1));
      return Promise.resolve(user);
    });
    stub(modal, 'success', function() { state.successes++; });
    stub(modal, 'error', function() { state.errors++; });
  });
  hooks.afterEach(function() { restoreStubs(); });

  test('a reserved seat shows a choice without changing management or sponsorship', function(assert) {
    assert.strictEqual(this.user.get('pending_org.id'), '1_90');
    assert.false(this.user.get('is_managed'));
    assert.false(this.user.get('is_sponsored'));
    assert.notOk(this.user.get('managing_org'));
    assert.notOk(this.user.serialize().seat_invitations);
  });

  test('approval and decline each answer the offer on screen and reload the account', async function(assert) {
    await this.user.respondToOrganization(true);
    assert.strictEqual(this.user.get('pending_org.id'), '1_23');
    await this.user.respondToOrganization(false);
    assert.deepEqual(this.state.requests, [
      { url: '/api/v1/users/1_52/respond_to_organization', type: 'POST',
        data: { organization_id: '1_90', invitation_id: 'first', decision: 'approve' } },
      { url: '/api/v1/users/1_52/respond_to_organization', type: 'POST',
        data: { organization_id: '1_23', invitation_id: 'second', decision: 'decline' } }
    ]);
    assert.strictEqual(this.state.reloads, 2);
    assert.strictEqual(this.state.successes, 2);
    assert.notOk(this.user.get('pending_org'));
    assert.notOk(this.user.get('supervisor_key'));
  });

  test('a repeat click cannot submit a second decision, and an error never reports success', async function(assert) {
    this.state.result = { error: 'stale' };
    await Promise.all([this.user.respondToOrganization(true), this.user.respondToOrganization(false)]);
    assert.strictEqual(this.state.requests.length, 1);
    assert.strictEqual(this.state.errors, 1);
    assert.strictEqual(this.state.successes, 0);
    assert.strictEqual(this.user.get('pending_org.id'), '1_90');
  });

  test('a changed invitation between display and click cannot select another organization', async function(assert) {
    const displayed = this.user.get('pending_org');
    this.user.set('seat_invitations', this.user.get('seat_invitations').slice(1));
    await this.user.respondToOrganization(true, displayed);
    assert.strictEqual(this.state.requests.length, 0);
    assert.strictEqual(this.user.get('pending_org.id'), '1_23');
  });

  test('a legacy invite identifies its own organization when another is already sponsoring', async function(assert) {
    this.user.set('seat_invitations', []);
    this.user.set('organizations', [
      { type: 'user', id: '1_1', name: 'Test School', pending: false, sponsored: true },
      { type: 'user', id: '1_2', name: 'Test Team', pending: true, added: '2026-01-01T00:00:00Z' }
    ]);
    await this.user.respondToOrganization(false);
    assert.deepEqual(this.state.requests[0].data, {
      organization_id: '1_2', invitation_id: 'legacy:2026-01-01T00:00:00Z', decision: 'decline'
    });
    assert.strictEqual(this.user.get('managing_org.id'), '1_1');
  });

  test('the dashboard, account, boards and subscription controls use the same decision path', async function(assert) {
    const answers = [];
    const user = EmberObject.create({ pending_org: { id: '1_90', invitation_id: 'first' } });
    user.respondToOrganization = function(approve) { answers.push(approve); return Promise.resolve(false); };
    const context = EmberObject.create({ model: user, appState: { currentUser: user } });
    const actions = (name) => this.owner.factoryFor(name).class.proto().actions;
    await actions('controller:user/index').approve_or_reject_org.call(context, 'user_reject');
    await actions('controller:user/subscription').approve_or_reject_org.call(context, true);
    await actions('component:dashboard/authenticated-view').approve_or_reject_org.call(context, 'user_approve');
    assert.deepEqual(answers, [false, true, true]);
  });
});
