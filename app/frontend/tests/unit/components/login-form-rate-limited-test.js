import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { settled } from '@ember/test-helpers';
import { setupTest } from '../../helpers';
import i18n from '../../../utils/i18n';

/* #1640: a sign-in refused by the server's rate limit says so, instead of the generic error.
 * services/session.js authenticate rejects a 429 as {error: 'rate_limited'} (tests/utils/session-test.js). */
module('Unit | Component | login-form rate limited', function(hooks) {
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

  test('a rate-limited sign-in shows the "too many requests" message', async function(assert) {
    var comp = signIn(this.owner, {error: 'rate_limited'});
    await settled();
    assert.strictEqual(comp.get('login_error'), i18n.t('request_throttled', "Too many requests, please wait a few minutes and try again."));
    assert.false(comp.get('logging_in'));
  });

  test('a wrong password still shows the wrong-password message', async function(assert) {
    var comp = signIn(this.owner, {error: "Invalid authentication attempt"});
    await settled();
    assert.strictEqual(comp.get('login_error'), i18n.t('invalid_login', "Invalid user name or password"));
  });
});
