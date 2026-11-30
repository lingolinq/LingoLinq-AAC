import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { settled } from '@ember/test-helpers';
import { setupTest } from '../../helpers';
import capabilities from '../../../utils/capabilities';

/* THE CODE SCREEN WORKS FROM THE TOKEN IT KEEPS, NOT FROM THE SAVED SESSION. A sign-in still waiting
 * for its 2FA code is not saved as the session (services/session.js confirm_authentication, #1403),
 * so the "Confirm Login" screen must hold that token itself (prompt_2fa.token), send it with the
 * code, and save only the confirmed token the server returns. */
module('Unit | Component | login-form 2FA code', function(hooks) {
  setupTest(hooks);

  var savedToken;
  hooks.beforeEach(function() {
    savedToken = Object.getOwnPropertyDescriptor(capabilities, 'access_token');
  });
  hooks.afterEach(function() {
    if(savedToken) {
      Object.defineProperty(capabilities, 'access_token', savedToken);
    } else {
      delete capabilities.access_token;
    }
  });

  function form(owner, attrs) {
    return owner.factoryFor('component:login-form').create(attrs);
  }

  test('an unconfirmed sign-in opens the code prompt with its own token', function(assert) {
    var confirmed = [];
    var comp = form(this.owner, {
      session: EmberObject.create({ confirm_authentication: function(res) { confirmed.push(res); return RSVP.resolve(); } })
    });
    comp.handle_auth({ access_token: 'pending-token', user_name: 'judy', missing_2fa: true, set_2fa: 'otpauth://totp/LingoLinq:judy:?secret=ABC' });
    assert.strictEqual(comp.get('prompt_2fa.token'), 'pending-token');
    assert.strictEqual(comp.get('prompt_2fa.uri'), 'otpauth://totp/LingoLinq:judy:?secret=ABC');
    // Pins only that handle_auth itself installs nothing; the guard against saving the unconfirmed
    // sign-in is services/session.js confirm_authentication, tested in tests/utils/session-test.js.
    assert.deepEqual(confirmed, [], 'handle_auth does not install the sign-in itself');
  });

  test('confirming the code sends the kept token and saves the confirmed one', async function(assert) {
    var urls = [];
    var confirmed = [];
    var handled = [];
    var comp = form(this.owner, {
      persistence: EmberObject.create({
        ajax: function(url) {
          urls.push(url);
          return RSVP.resolve({ authenticated: true, valid_2fa: true, token: { access_token: 'confirmed-token', user_name: 'judy' } });
        }
      }),
      session: EmberObject.create({ confirm_authentication: function(res) { confirmed.push(res); return RSVP.resolve(); } }),
      handle_auth: function(res) { handled.push(res); }
    });
    comp.set('prompt_2fa', { needed: true, token: 'pending-token' });
    comp.set('code_2fa', '123456');
    comp.send('confirm_2fa');
    await settled();
    assert.strictEqual(urls.length, 1);
    var query = new URL(urls[0], 'http://localhost').searchParams;
    assert.strictEqual(query.get('access_token'), 'pending-token', 'the code check carries the kept token');
    assert.strictEqual(query.get('2fa_code'), '123456', 'and the code');
    assert.deepEqual(confirmed.map(function(t) { return t.access_token; }), ['confirmed-token'], 'only the confirmed token is installed');
    assert.strictEqual(confirmed[0].missing_2fa, undefined);
    assert.deepEqual(handled.map(function(t) { return t.access_token; }), ['confirmed-token']);
    assert.deepEqual(comp.get('status_2fa'), { confirmed: true });
  });
});
