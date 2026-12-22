import { module, test } from 'qunit';
import { setupTest } from '../../helpers';
import { settled } from '@ember/test-helpers';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import Subscription from 'frontend/utils/subscription';
import progress_tracker from 'frontend/utils/progress_tracker';
import apiErrorMessage from 'frontend/utils/api_error_message';
import i18n from 'frontend/utils/i18n';
import modal from 'frontend/utils/modal';
import { stub, restoreStubs } from '../../helpers/jasmine';

// The purchase POST is rejected by the app's $.ajax wrapper (utils/extras.js) as
// {fakeXHR, message, result}. On an HTTP error, result is the server's error
// string (extras.js copies responseJSON.error into result) and fakeXHR still
// carries responseJSON. Stripe is never opened: Subscription.purchase is stubbed
// and resolves a fake token. No card, no Stripe key, no real purchase.

var LOGOUT = "Purchase failed unexpectedly. Please try logging out and back in. If that doesn't work, please contact support for help.";
var UNAUTHENTICATED = "Purchase failed, it looks like your login may have timed out. Please try logging out and back in. If that doesn't help, please contact support and we'll help figure things out.";
var TRY_AGAIN = "Purchase failed. Please try again or contact support for help.";
var CARD_DECLINED = "Purchase failed, your card was declined. Please try a different card or contact support for help.";
var CARD_FRAUD = "Purchase failed, our billing system has flagged your card as high-risk. Please try a different card or contact support for help.";
var CARD_STOLEN = "Purchase failed, our billing system has flagged your card as being stolen. Please try a different card or contact support for help.";

function logoutMessage() {
  return i18n.t('user_subscription_update_failed_logout', LOGOUT);
}

function unauthenticatedMessage() {
  return i18n.t('user_subscription_unauthenticated', UNAUTHENTICATED);
}

function tryAgainMessage() {
  return i18n.t('user_subscription_update_failed_try_again', TRY_AGAIN);
}

// HTTP error shape the wrapper actually rejects with: result is a string, so
// `result.error` is undefined. fakeXHR.responseJSON.error is the same string,
// which is what apiErrorMessage reads.
function httpError(serverText, status) {
  var body = { error: serverText, status: status };
  return {
    fakeXHR: {
      status: status,
      readyState: 4,
      statusText: 'error',
      responseJSON: body,
      responseText: JSON.stringify(body)
    },
    message: 'error',
    result: serverText
  };
}

// A 200 that still carries an error body. The wrapper puts the body object on
// result (extras.js success path), not a string.
function http200Error(serverText) {
  var body = { error: serverText, status: 400 };
  return {
    fakeXHR: { status: 200, responseJSON: body },
    message: 'success',
    result: body
  };
}

// Record a throw from the component's rejection callback so the test can assert
// on it. Returning normally keeps the chained promise from becoming an
// unhandled rejection that would stop the other assertions from running.
function rejectRecording(shape, thrown) {
  var rejected = RSVP.reject(shape);
  var originalThen = rejected.then.bind(rejected);
  rejected.then = function(onFulfilled, onRejected) {
    return originalThen(onFulfilled, function(value) {
      try {
        if (onRejected) {
          return onRejected(value);
        }
      } catch (e) {
        thrown.push(e);
      }
    });
  };
  return rejected;
}

module('Unit | Component | subscription-form purchase error', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    this.originalReady = Subscription.ready;
    Subscription.ready = true;
    this.components = [];
  });

  hooks.afterEach(function() {
    restoreStubs();
    Subscription.ready = this.originalReady;
    this.components.forEach(function(component) {
      if (component && !component.isDestroyed) {
        component.destroy();
      }
    });
  });

  async function drive(context, opts) {
    var thrown = [];
    var errors = [];
    var authErrors = [];
    var state = { resetCalls: 0, ajaxCalls: 0, urls: [], types: [] };
    var subscription = EmberObject.create({
      valid: true,
      subscription_amount: 'long_term_150',
      subscription_type: 'long_term',
      user_type: 'communicator',
      extras: false,
      communicator_type: true,
      included_supporters: 0,
      gift_code: null,
      long_term_subscription: true,
      amount_in_dollars: 150,
      subscription_amount_plus_trial: 'long_term_150',
      finalizing_purchase: false,
      reset: function() {
        state.resetCalls++;
        this.set('subscription_amount', null);
        this.set('subscription_type', 'monthly');
        this.set('finalizing_purchase', false);
      }
    });
    var user = EmberObject.create({ user_name: 'purchase-error-fixture' });
    var component = context.owner.factoryFor('component:subscription-form').create({
      user: user,
      subscription: subscription,
      subscription_error: opts.onError || function(msg) { errors.push(msg); },
      subscription_authentication_error: function(msg) { authErrors.push(msg); }
    });
    context.components.push(component);
    stub(Subscription, 'purchase', function() {
      return RSVP.resolve({ id: 'stub-purchase-token' });
    });
    var persistence = component.persistence || component.get('persistence');
    stub(persistence, 'ajax', function(url, ajaxOpts) {
      state.ajaxCalls++;
      state.urls.push(url);
      state.types.push(ajaxOpts && ajaxOpts.type);
      if (opts.reject) {
        return rejectRecording(opts.reject, thrown);
      }
      return RSVP.resolve(opts.resolveBody || { progress: { status_url: '/api/v1/progress/stub' } });
    });
    if (opts.trackEvent) {
      stub(progress_tracker, 'track', function(progress, callback) {
        callback(opts.trackEvent);
      });
    }
    component.send('purchase');
    // The billing page and the subscribe modal remove this component while
    // finalizing_purchase is true, before the POST answers.
    if (opts.destroyBeforeSettle) {
      component.destroy();
    }
    await settled();
    return { thrown: thrown, errors: errors, authErrors: authErrors, subscription: subscription, component: component, state: state };
  }

  test('an HTTP error whose result is the server string does not throw, does not reset the form, and shows that text', async function(assert) {
    assert.expect(12);
    var err = httpError('Not authorized', 400);
    var result = await drive(this, { reject: err });

    assert.strictEqual(result.thrown.length, 0, result.thrown[0] && (result.thrown[0].message || String(result.thrown[0])));
    assert.strictEqual(result.state.resetCalls, 0, 'the form is not reset');
    assert.strictEqual(result.subscription.get('subscription_amount'), 'long_term_150');
    assert.false(result.subscription.get('finalizing_purchase'), 'not left on Confirming');
    assert.strictEqual(result.component.get('purchase_state'), null, 'not left on Checking');
    assert.strictEqual(result.state.ajaxCalls, 1, 'the failure does not send a second purchase');
    assert.strictEqual(result.state.urls[0], '/api/v1/users/purchase-error-fixture/subscription');
    assert.strictEqual(result.state.types[0], 'POST');
    assert.deepEqual(result.errors, [apiErrorMessage(err, logoutMessage())]);
    assert.strictEqual(result.errors[0], 'Not authorized');
    assert.strictEqual(result.authErrors.length, 0);

    result.component.send('purchase');
    await settled();
    assert.strictEqual(result.state.ajaxCalls, 2, 'the form accepts another attempt after the failure');
  });

  test('a rejection after the form has been removed still clears confirming and shows the server text', async function(assert) {
    assert.expect(4);
    var err = httpError('Not authorized', 400);
    var result = await drive(this, { reject: err, destroyBeforeSettle: true });

    assert.strictEqual(result.thrown.length, 0, result.thrown[0] && (result.thrown[0].message || String(result.thrown[0])));
    assert.false(result.subscription.get('finalizing_purchase'));
    assert.strictEqual(result.state.resetCalls, 0);
    assert.deepEqual(result.errors, ['Not authorized']);
  });

  test('a 200 that carries an error object shows the server text and does not reset', async function(assert) {
    assert.expect(5);
    var err = http200Error('Not authorized');
    var result = await drive(this, { reject: err });

    assert.strictEqual(result.thrown.length, 0, result.thrown[0] && (result.thrown[0].message || String(result.thrown[0])));
    assert.strictEqual(result.state.resetCalls, 0);
    assert.strictEqual(result.subscription.get('subscription_amount'), 'long_term_150');
    assert.deepEqual(result.errors, [apiErrorMessage(err, logoutMessage())]);
    assert.strictEqual(result.errors[0], 'Not authorized');
  });

  test('an access-token HTTP error shows the existing translated message and does not reset', async function(assert) {
    assert.expect(6);
    var err = httpError('Access token required for this endpoint: missing token', 400);
    var result = await drive(this, { reject: err });
    var expected = unauthenticatedMessage();

    assert.strictEqual(result.thrown.length, 0, result.thrown[0] && (result.thrown[0].message || String(result.thrown[0])));
    assert.strictEqual(result.state.resetCalls, 0);
    assert.strictEqual(result.subscription.get('subscription_amount'), 'long_term_150');
    assert.deepEqual(result.authErrors, [expected]);
    assert.deepEqual(result.errors, [expected], 'the wired callback shows the same translated message');
    assert.false(result.subscription.get('finalizing_purchase'));
  });

  test('a rejection with no server sentence keeps the translated logout message and does not reset', async function(assert) {
    assert.expect(4);
    var err = {
      fakeXHR: { status: 500, statusText: 'Internal Server Error' },
      message: 'error',
      result: 'Internal Server Error'
    };
    var result = await drive(this, { reject: err });

    assert.strictEqual(result.thrown.length, 0, result.thrown[0] && (result.thrown[0].message || String(result.thrown[0])));
    assert.strictEqual(result.state.resetCalls, 0);
    assert.deepEqual(result.errors, [logoutMessage()]);
    assert.strictEqual(result.errors[0], apiErrorMessage(err, logoutMessage()));
  });

  test('an offline rejection keeps the translated logout message and does not reset', async function(assert) {
    assert.expect(4);
    var err = { offline: true, error: 'not online' };
    var result = await drive(this, { reject: err });

    assert.strictEqual(result.thrown.length, 0, result.thrown[0] && (result.thrown[0].message || String(result.thrown[0])));
    assert.strictEqual(result.state.resetCalls, 0);
    assert.deepEqual(result.errors, [logoutMessage()]);
    assert.notStrictEqual(result.errors[0], 'not online');
  });

  test('the billing controller shows the server text through its error action', async function(assert) {
    assert.expect(3);
    var shown = [];
    stub(modal, 'error', function(text) { shown.push(text); });
    var controller = this.owner.lookup('controller:user/subscription');
    var err = httpError('Not authorized', 400);
    var result = await drive(this, {
      reject: err,
      onError: controller.ctrlAction('subscription_error')
    });

    assert.strictEqual(result.thrown.length, 0, result.thrown[0] && (result.thrown[0].message || String(result.thrown[0])));
    assert.strictEqual(result.state.resetCalls, 0);
    assert.deepEqual(shown, [apiErrorMessage(err, logoutMessage())]);
  });

  test('card declines still use the existing translated messages and still reset the form', async function(assert) {
    assert.expect(12);
    var cases = [
      [{ status: 'finished', result: { success: false, error: 'card_declined' } }, i18n.t('card_declined', CARD_DECLINED)],
      [{ status: 'finished', result: { success: false, error: 'card_declined', decline_code: 'fraudulent' } }, i18n.t('card_declined_by_billing_high_risk', CARD_FRAUD)],
      [{ status: 'finished', result: { success: false, error: 'card_declined', decline_code: 'stolen_card' } }, i18n.t('card_declined_by_billing_stolen', CARD_STOLEN)]
    ];
    for (var i = 0; i < cases.length; i++) {
      var result = await drive(this, { trackEvent: cases[i][0] });
      assert.strictEqual(result.thrown.length, 0);
      assert.deepEqual(result.errors, [cases[i][1]]);
      assert.strictEqual(result.state.resetCalls, 1, 'a card decline still resets');
      assert.false(result.subscription.get('finalizing_purchase'));
    }
  });

  test('other purchase progress failures keep the existing try-again message and still reset', async function(assert) {
    assert.expect(8);
    var events = [
      { status: 'errored', sub_status: 'server_unresponsive' },
      { status: 'finished', result: { success: false, error: 'plan_unavailable' } }
    ];
    for (var i = 0; i < events.length; i++) {
      var result = await drive(this, { trackEvent: events[i] });
      assert.strictEqual(result.thrown.length, 0);
      assert.deepEqual(result.errors, [tryAgainMessage()]);
      assert.strictEqual(result.state.resetCalls, 1);
      assert.strictEqual(result.component.get('purchase_state'), null);
    }
  });
});
