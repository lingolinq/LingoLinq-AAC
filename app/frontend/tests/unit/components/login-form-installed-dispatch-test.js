import { module, test } from 'qunit';
import RSVP from 'rsvp';
import { reload_once_settled } from 'frontend/components/login-form';

// The installed app reloads after sign-in, behind a full-screen overlay only that reload removes. It
// must reload when loading the account fails or hangs too, as the website does, or the overlay stays.
module('Unit | login form | installed app dispatch', function() {
  function counter() {
    var fn = function() { fn.count++; };
    fn.count = 0;
    return fn;
  }
  var not_signing_out = function() { return false; };
  var tick = function(ms) { return new Promise(function(resolve) { setTimeout(resolve, ms || 0); }); };

  test('reloads when the account loads', async function(assert) {
    var reload = counter();
    reload_once_settled(RSVP.resolve(), reload, not_signing_out, 20);
    await tick(60);
    assert.strictEqual(reload.count, 1, 'once, and not again at the timeout');
  });

  test('reloads when loading the account fails', async function(assert) {
    var reload = counter();
    reload_once_settled(RSVP.reject({ error: 'authentication required' }), reload, not_signing_out, 5000);
    await tick(20);
    assert.strictEqual(reload.count, 1);
  });

  test('reloads when loading the account hangs', async function(assert) {
    var reload = counter(), answer = RSVP.defer();
    reload_once_settled(answer.promise, reload, not_signing_out, 20);
    await tick(5);
    assert.strictEqual(reload.count, 0, 'not before the timeout');
    await tick(60);
    assert.strictEqual(reload.count, 1);
    answer.resolve();
    await tick(5);
    assert.strictEqual(reload.count, 1, 'a late answer does not reload again');
  });

  test('a failure that is already signing the person out is left to that sign-out, which reloads', async function(assert) {
    var reload = counter();
    reload_once_settled(RSVP.reject({}), reload, function() { return true; }, 30);
    await tick(10);
    assert.strictEqual(reload.count, 0, 'the sign-out is clearing this device');
    await tick(60);
    assert.strictEqual(reload.count, 1, 'but the overlay never stays if that does not reload');
  });
});
