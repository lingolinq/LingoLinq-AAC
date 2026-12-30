import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { settled } from '@ember/test-helpers';
import { setupTest } from '../../helpers';

/* #1640: someone who supervises an account can unlock sign-in from the account page
 * (POST /api/v1/users/:id/unlock_sign_in, users_controller.rb#unlock_sign_in). */
module('Unit | Controller | user/index unlock sign-in', function(hooks) {
  setupTest(hooks);

  function controller(context, ajax) {
    var calls = [];
    // Created with its model, not `set` afterwards (user-index-is-self-test.js: the daily-use observer).
    var ctrl = context.owner.factoryFor('controller:user/index').create({
      model: EmberObject.create({ id: '1_7', user_name: 'aiden_parker', sign_in_locked: true }),
      persistence: { ajax: function(url, opts) { calls.push([url, opts.type]); return ajax(); } }
    });
    return { ctrl: ctrl, calls: calls };
  }

  test('unlocking clears the notice', async function(assert) {
    var c = controller(this, function() { return RSVP.resolve({unlocked: true}); });
    c.ctrl.send('unlock_sign_in');
    await settled();
    assert.deepEqual(c.calls, [['/api/v1/users/aiden_parker/unlock_sign_in', 'POST']]);
    assert.false(c.ctrl.get('model.sign_in_locked'));
    assert.strictEqual(c.ctrl.get('unlock_sign_in_state'), null);
  });

  test('a failed unlock keeps the notice and says so', async function(assert) {
    var c = controller(this, function() { return RSVP.reject({}); });
    c.ctrl.send('unlock_sign_in');
    await settled();
    assert.true(c.ctrl.get('model.sign_in_locked'));
    assert.true(c.ctrl.get('unlock_sign_in_state.error'));
  });
});
