import { module, test } from 'qunit';
import RSVP from 'rsvp';
import $ from 'jquery';
import { setupTest } from '../../helpers';
import LingoLinq from 'frontend/app';
import capabilities from 'frontend/utils/capabilities';

/* A REQUEST CAN NAME THE TOKEN IT SENDS (audit LL-fc1fe3578e). The $.ajax wrapper (utils/extras.js) writes
 * Authorization from request_token (utils/request_identity.js), replacing any header the caller passed. The
 * 2FA code check must send the sign-in's own pending token, which is never the session's
 * (components/login-form.js confirm_2fa), so it passes it as `auth_token`. That token is sent as given and
 * is not copied into capabilities. Driven through the real wrapper with $.realAjax stubbed. */
module('Unit | Utility | extras auth_token', function(hooks) {
  setupTest(hooks);

  var original_real, had_session, original_session, saved_token, sent;
  hooks.beforeEach(function() {
    original_real = $.realAjax;
    had_session = Object.prototype.hasOwnProperty.call(LingoLinq, 'session');
    original_session = LingoLinq.session;
    saved_token = Object.getOwnPropertyDescriptor(capabilities, 'access_token');
    capabilities.access_token = 'session-token';
    sent = [];
    $.realAjax = function(opts) {
      sent.push(opts);
      return RSVP.resolve({ ok: true });
    };
  });
  hooks.afterEach(function() {
    $.realAjax = original_real;
    if(saved_token) { Object.defineProperty(capabilities, 'access_token', saved_token); } else { delete capabilities.access_token; }
    if(had_session) { LingoLinq.session = original_session; } else { delete LingoLinq.session; }
  });

  test('without auth_token the session token is sent', async function(assert) {
    await $.ajax('/api/v1/token_check?rnd=1', { type: 'GET' });
    assert.strictEqual(sent[0].headers['Authorization'], 'Bearer session-token');
  });

  test('auth_token is sent instead of the session token, and capabilities keeps the session token', async function(assert) {
    await $.ajax('/api/v1/token_check?rnd=1', { type: 'GET', auth_token: 'pending-token' });
    assert.strictEqual(sent[0].headers['Authorization'], 'Bearer pending-token');
    assert.strictEqual(capabilities.access_token, 'session-token', 'the named token is not installed as the session');
  });
});
