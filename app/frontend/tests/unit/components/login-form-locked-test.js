import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { settled } from '@ember/test-helpers';
import { setupTest } from '../../helpers';
import { lockedMessage, wrongPasswordMessage } from '../../../utils/password_lockout';

/* #1640: a sign-in refused by the wrong-password lockout says so, and the last try before it warns.
 * The server answers {error: 'account_locked'} or adds attempts_left: 1 (session_controller.rb#token). */
module('Unit | Component | login-form locked', function(hooks) {
  setupTest(hooks);

  function signIn(owner, rejection) {
    var comp = owner.factoryFor('component:login-form').create({
      identification: 'judy',
      password: 'not-shown',
      session: EmberObject.create({ authenticate: function() { return RSVP.reject(rejection); } })
    });
    comp.send('authenticate');
    return comp;
  }

  test('a locked account shows the locked message', async function(assert) {
    var comp = signIn(this.owner, {error: 'account_locked', password_locked: true});
    await settled();
    assert.strictEqual(comp.get('login_error'), lockedMessage());
  });

  test('the last try before the lock warns', async function(assert) {
    var comp = signIn(this.owner, {error: "Invalid authentication attempt", attempts_left: 1});
    await settled();
    assert.strictEqual(comp.get('login_error'), wrongPasswordMessage({attempts_left: 1}));
    assert.notStrictEqual(comp.get('login_error'), wrongPasswordMessage({}));
  });
});
