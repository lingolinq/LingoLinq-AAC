import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import $ from 'jquery';
import { settled } from '@ember/test-helpers';
import { setupTest } from '../../helpers';
import LingoLinq from 'frontend/app';
import capabilities from '../../../utils/capabilities';

/* THE 2FA CODE CHECK SENDS THE SIGN-IN'S OWN TOKEN AS A HEADER, NEVER IN THE URL (audit LL-fc1fe3578e).
 * A token in a request URL reaches Cloud Run request logs (#1033). The pending token is not saved as the
 * session (services/session.js confirm_authentication), and capabilities.sync_access_token
 * (utils/capabilities.js) puts the saved login's token, which can be another tab's, back into capabilities.
 * So the check names its token (`auth_token`) rather than letting the $.ajax wrapper (utils/extras.js) pick
 * one; the server validates the header token when the URL has none (session_controller.rb:602).
 * Driven through the real persistence.ajax and $.ajax wrapper, with only $.realAjax stubbed. */
module('Unit | Component | login-form 2FA token header', function(hooks) {
  setupTest(hooks);

  var original_real, had_session, original_session, saved_token, sent;
  hooks.beforeEach(function() {
    original_real = $.realAjax;
    had_session = Object.prototype.hasOwnProperty.call(LingoLinq, 'session');
    original_session = LingoLinq.session;
    saved_token = Object.getOwnPropertyDescriptor(capabilities, 'access_token');
    sent = [];
    $.realAjax = function(opts) {
      sent.push(opts);
      return RSVP.resolve({ authenticated: false, valid_2fa: false });
    };
  });
  hooks.afterEach(function() {
    $.realAjax = original_real;
    if(saved_token) { Object.defineProperty(capabilities, 'access_token', saved_token); } else { delete capabilities.access_token; }
    if(had_session) { LingoLinq.session = original_session; } else { delete LingoLinq.session; }
  });

  // The component's own persistence service (its ajax goes through the $.ajax wrapper), held online.
  function form(owner) {
    owner.lookup('service:persistence').set('online', true);
    return owner.factoryFor('component:login-form').create({
      session: EmberObject.create({ confirm_authentication: function() { return RSVP.resolve(); } })
    });
  }

  test('the code check sends the kept token as the header even when another token is in capabilities', async function(assert) {
    // Another session's token, as sync_access_token leaves it when the saved login is another tab's.
    capabilities.access_token = 'other-session-token';
    var comp = form(this.owner);
    comp.set('prompt_2fa', { needed: true, token: 'pending-token' });
    comp.set('code_2fa', '123456');
    comp.send('confirm_2fa');
    await settled();
    assert.strictEqual(sent.length, 1);
    var query = new URL(sent[0].url, 'http://localhost').searchParams;
    assert.false(query.has('access_token'), 'no token in the URL');
    assert.strictEqual(query.get('2fa_code'), '123456');
    assert.strictEqual(sent[0].headers['Authorization'], 'Bearer pending-token', 'the kept token, not the session\'s');
    assert.strictEqual(capabilities.access_token, 'other-session-token', 'capabilities is left alone');
  });

  test('with no kept token nothing is sent and the code screen shows the error', async function(assert) {
    capabilities.access_token = 'other-session-token';
    var comp = form(this.owner);
    comp.set('prompt_2fa', { needed: true });
    comp.set('code_2fa', '123456');
    comp.send('confirm_2fa');
    await settled();
    assert.strictEqual(sent.length, 0, 'no code check under another session\'s token');
    assert.deepEqual(comp.get('status_2fa'), { error: true });
  });
});
