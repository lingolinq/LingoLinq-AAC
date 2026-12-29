import { module, test } from 'qunit';
import signupError from 'frontend/utils/signup_error';

/* A FAILED SIGN-UP SAYS WHY (2026-12-28, two-step signup). The page read
 * err.errors[0], but the app's $.ajax wrapper rejects with {fakeXHR, message, result}
 * and keeps the body on fakeXHR.responseJSON (utils/api_error_message.js), so a bad
 * start code or a blocked email always showed the generic error.
 */
module('Unit | Utility | signup error', function() {
  test('a bad start code (HTTP 400 body)', function(assert) {
    var err = { fakeXHR: { status: 400, responseJSON: { error: 'invalid start code', start_code_error: true, status: 400 } }, message: 'error', result: 'invalid start code' };
    assert.deepEqual(signupError(err), { start_code: true });
  });

  test('a blocked email (HTTP 400 body)', function(assert) {
    var err = { fakeXHR: { status: 400, responseJSON: { error: 'user creation failed', errors: ['blocked email address'] } }, message: 'error', result: 'user creation failed' };
    assert.deepEqual(signupError(err), { email_blocked: true });
  });

  test('a 200 response that carries the error in result', function(assert) {
    var err = { fakeXHR: { status: 200 }, message: 'success', result: { error: 'invalid start code', start_code_error: true } };
    assert.deepEqual(signupError(err), { start_code: true });
  });

  test('a rate-limited sign-up (429, from develop #1640)', function(assert) {
    var err = { fakeXHR: { status: 429, responseText: 'Retry later' }, message: 'error', result: '' };
    assert.deepEqual(signupError(err), { rate_limited: true });
  });

  test('anything else is the generic error', function(assert) {
    assert.true(signupError({ fakeXHR: { status: 500, responseJSON: { error: 'boom' } } }));
    assert.true(signupError({ fakeXHR: { status: 0 }, message: 'error', result: 'timeout' }));
    assert.true(signupError(null));
  });
});
