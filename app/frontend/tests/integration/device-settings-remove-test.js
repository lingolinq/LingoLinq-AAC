import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, settled, click, findAll } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import * as QUnit from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import modalUtil from 'frontend/utils/modal';

/*
 * Removing a device signs it out, so the trash button asks first. One mis-tap must not take
 * away somebody's speaking device.
 */
QUnit.module('Integration | device-settings remove', function(hooks) {
  setupRenderingTest(hooks);

  hooks.beforeEach(function() {
    modalUtil.last_template = null;
    modalUtil._component_based_template = null;
    modalUtil.last_promise = null;
    modalUtil.last_any_template = null;
    const svc = this.owner.lookup('service:modal');
    svc.set('currentTemplate', null);
    this.owner.lookup('service:persistence').set('online', true);

    const removed = this.removed = [];
    const test = this;
    test.answer = function() { return RSVP.resolve(); };
    test.user = EmberObject.extend({
      remove_device(id) {
        removed.push(id);
        return test.answer().then(() => {
          this.set('devices', this.get('devices').filter(function(d) { return d.id !== id; }));
        });
      }
    }).create({
      permissions: { edit: true, delete: true },
      devices: [
        { id: '1', name: 'This one', current_device: true },
        { id: '2', name: 'Tablet' },
        { id: '3', name: 'Phone' }
      ]
    });
    test.openModal = async function() {
      await render(hbs`<ModalContainer />`);
      svc.open('device-settings', test.user);
      await settled();
    };
  });

  const trash = () => findAll('.la-devices-remove-btn');
  const confirm = () => findAll('.la-devices-item__confirm');

  QUnit.test('the trash button asks before it removes anything', async function(assert) {
    await this.openModal();
    assert.strictEqual(trash().length, 2, 'precondition: not on the current device');
    await click(trash()[0]);
    assert.deepEqual(this.removed, [], 'nothing removed yet');
    assert.strictEqual(confirm().length, 1, 'asks');

    await click('.la-devices-item__confirm .md-modal-btn--primary');
    assert.deepEqual(this.removed, ['2'], 'removes the one asked about');
    assert.strictEqual(trash().length, 1, 'it left the list');
    assert.strictEqual(confirm().length, 0, 'the question is gone');
  });

  QUnit.test('Cancel removes nothing, and only one device is asked about at a time', async function(assert) {
    await this.openModal();
    await click(trash()[0]);
    await click(trash()[1]);
    assert.strictEqual(confirm().length, 1, 'one question');
    await click('.la-devices-item__confirm .md-modal-btn--cancel');
    assert.strictEqual(confirm().length, 0, 'the question is gone');
    assert.deepEqual(this.removed, [], 'nothing removed');
  });

  QUnit.test('closing the window drops an unanswered question', async function(assert) {
    await this.openModal();
    await click(trash()[0]);
    assert.strictEqual(confirm().length, 1, 'precondition: asking');
    await click('.la-devices-modal-wrap .la-modal-close');
    await this.openModal();
    assert.strictEqual(trash().length, 2, 'precondition: open again');
    assert.strictEqual(confirm().length, 0, 'not still asking');
  });

  QUnit.test('a failed removal says so and can be tried again', async function(assert) {
    this.answer = function() { return RSVP.reject({ error: 'nope' }); };
    await this.openModal();
    await click(trash()[0]);
    await click('.la-devices-item__confirm .md-modal-btn--primary');
    assert.dom('.la-devices-item__confirm .md-modal-status--error').exists('it says so');
    assert.strictEqual(trash().length, 2, 'the device is still listed');
    this.answer = function() { return RSVP.resolve(); };
    await click('.la-devices-item__confirm .md-modal-btn--primary');
    assert.strictEqual(trash().length, 1, 'the second try worked');
  });

  QUnit.test('someone who may edit but not remove sees no trash button', async function(assert) {
    this.user.set('permissions', { edit: true });
    await this.openModal();
    assert.strictEqual(trash().length, 0);
  });
});
