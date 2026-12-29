import { module, test } from 'qunit';
import i18n from '../../../utils/i18n';
import { lockedMessage, wrongPasswordMessage } from '../../../utils/password_lockout';

/* #1640: the sign-in messages for the wrong-password lockout (lib/password_attempts.rb). */
module('Unit | Utility | password_lockout', function() {
  test('a wrong password says so, and warns on the last try before the lock', function(assert) {
    assert.strictEqual(wrongPasswordMessage({error: "Invalid authentication attempt"}), i18n.t('invalid_login', "Invalid user name or password"));
    assert.strictEqual(wrongPasswordMessage({error: "Invalid authentication attempt", attempts_left: 1}),
      i18n.t('invalid_login_last_try', "Invalid user name or password. One more wrong password will lock this account on this network."));
    assert.strictEqual(wrongPasswordMessage(null), i18n.t('invalid_login', "Invalid user name or password"));
  });

  test('a locked account says how to get back in', function(assert) {
    assert.notStrictEqual(lockedMessage().indexOf("locked on this network"), -1);
  });
});
