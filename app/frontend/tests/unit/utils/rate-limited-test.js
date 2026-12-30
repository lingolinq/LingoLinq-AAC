import { module, test } from 'qunit';
import isRateLimited from 'frontend/utils/rate_limited';

/* #1640: the pages that call rate-limited paths show "Too many requests" for a 429 and their own
 * messages otherwise. The shapes are the app's $.ajax wrapper rejection (utils/extras.js) and the
 * rejections that carry no fakeXHR (offline, local store). */
module('Unit | Utility | rate limited', function() {
  test('a 429 from the server is a rate limit', function(assert) {
    assert.true(isRateLimited({fakeXHR: {status: 429, responseText: "Retry later\n"}, message: 'error', result: ''}));
  });

  test('other server errors are not', function(assert) {
    assert.false(isRateLimited({fakeXHR: {status: 400, responseJSON: {error: 'Invalid authentication attempt'}}, message: 'error', result: 'Bad Request'}));
    assert.false(isRateLimited({fakeXHR: {status: 0}, message: 'error', result: ''}));
  });

  test('rejections without fakeXHR are not, and do not throw', function(assert) {
    assert.false(isRateLimited(undefined));
    assert.false(isRateLimited(null));
    assert.false(isRateLimited("Retry later\n"));
    assert.false(isRateLimited({offline: true, error: 'not online', short_circuit: true}));
    assert.false(isRateLimited({error: 'failed to create in local db'}));
  });
});
