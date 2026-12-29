import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { settled } from '@ember/test-helpers';
import { setupTest } from '../../helpers';
import i18n from '../../../utils/i18n';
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

  // persistence.ajax rejects with {fakeXHR, message, result} (utils/extras.js ajax_reject); the Google link
  // reads the server's error from fakeXHR.
  function linkGoogle(owner, status, body) {
    var comp = owner.factoryFor('component:login-form').create({
      google_link_state: {},
      google_link_nonce: 'nonce',
      google_link_password: 'not-shown',
      persistence: { ajax: function() { return RSVP.reject({fakeXHR: {status: status, responseText: JSON.stringify(body)}, message: 'error', result: ''}); } }
    });
    comp.send('confirm_google_link');
    return comp;
  }

  test('the Google link says when the account is locked', async function(assert) {
    var comp = linkGoogle(this.owner, 400, {error: 'account_locked'});
    await settled();
    assert.strictEqual(comp.get('google_link_error'), lockedMessage());
  });

  test('the Google link says when the password is wrong', async function(assert) {
    var comp = linkGoogle(this.owner, 401, {error: 'invalid_password'});
    await settled();
    assert.strictEqual(comp.get('google_link_error'), i18n.t('google_link_invalid_password', "Password not accepted"));
  });

  test('the Google link says to wait when it is rate-limited', async function(assert) {
    var comp = linkGoogle(this.owner, 429, {error: 'rate_limited'});
    await settled();
    assert.strictEqual(comp.get('google_link_error'), i18n.t('request_throttled', "Too many requests, please wait a few minutes and try again."));
  });
});
