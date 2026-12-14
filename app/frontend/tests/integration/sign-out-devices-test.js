import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, settled, click, findAll } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import * as QUnit from 'qunit';
import RSVP from 'rsvp';
import modalUtil from 'frontend/utils/modal';

/* Asked after a password change. Signing out a speaking device takes away somebody's voice until
 * someone signs in on it, so nothing but the one button may do it. */
QUnit.module('Integration | sign-out-devices', function(hooks) {
  setupRenderingTest(hooks);

  hooks.beforeEach(async function() {
    modalUtil.last_template = null;
    modalUtil._component_based_template = null;
    modalUtil.last_promise = null;
    modalUtil.last_any_template = null;
    const svc = this.svc = this.owner.lookup('service:modal');
    svc.set('currentTemplate', null);
    const test = this;
    test.calls = 0;
    test.answer = () => RSVP.resolve({ signed_out: 1, failed: 0 });
    this.owner.lookup('service:persistence').ajax = function(url, opts) {
      test.calls++;
      test.sent = [opts.type, url];
      return test.answer();
    };
    await render(hbs`<ModalContainer />`);
    svc.open('sign-out-devices', { user: { user_name: 'fred' } });
    await settled();
  });

  const confirm = '.md-modal-btn--cancel';
  const buttons = () => findAll('.md-modal-footer button').map((b) => b.textContent.trim());

  QUnit.test('it asks, and keeping them signed in does nothing', async function(assert) {
    assert.deepEqual(buttons(), ['Keep them signed in', 'Sign out my other devices']);
    await click('.md-modal-btn--primary');
    assert.strictEqual(this.calls, 0);
    assert.strictEqual(this.svc.get('currentTemplate'), null, 'closed');
  });

  QUnit.test('the X does nothing either', async function(assert) {
    await click('.la-modal-close');
    assert.strictEqual(this.calls, 0);
  });

  QUnit.test('signing them out says so', async function(assert) {
    await click(confirm);
    assert.strictEqual(this.calls, 1);
    assert.deepEqual(this.sent, ['POST', '/api/v1/users/fred/sign_out_other_devices']);
    assert.dom('[role="status"]').includesText('Your other devices are signed out');
    assert.deepEqual(buttons(), ['Close']);
  });

  QUnit.test('once it has started, nothing offers to keep them signed in', async function(assert) {
    const answer = RSVP.defer();
    this.answer = () => answer.promise;
    await click(confirm);
    assert.deepEqual(buttons(), ['Close']);
    assert.dom('[role="status"]').includesText('Signing out');
    assert.strictEqual(document.activeElement.id, 'sign-out-devices-title', 'the keyboard is still in the window');
    answer.resolve({ signed_out: 1, failed: 0 });
    await settled();
    assert.dom('[role="status"]').includesText('Your other devices are signed out');
  });

  QUnit.test('a failure after it was closed is still reported', async function(assert) {
    assert.expect(2);
    const answer = RSVP.defer(), errors = [], real = modalUtil.error;
    modalUtil.error = (text) => errors.push(text);
    try {
      this.answer = () => answer.promise;
      await click(confirm);
      await click('.la-modal-close');
      answer.reject();
      await settled();
      assert.strictEqual(errors.length, 1);
      assert.ok(/may still be signed in/.test(errors[0]));
    } finally {
      modalUtil.error = real;
    }
  });

  QUnit.test('a failure says so and can be tried again', async function(assert) {
    this.answer = () => RSVP.reject();
    await click(confirm);
    assert.dom('[role="alert"]').exists();
    this.answer = () => RSVP.resolve({ signed_out: 1, failed: 1 });
    await click(confirm);
    assert.dom('[role="alert"]').exists('one device that failed is a failure too');
    this.answer = () => RSVP.resolve({ signed_out: 1, failed: 0 });
    await click(confirm);
    assert.strictEqual(this.calls, 3);
    assert.dom('[role="status"]').includesText('Your other devices are signed out');
    assert.dom('[role="alert"]').doesNotExist();
  });
});
