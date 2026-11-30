import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import { cached_self_is, signed_in_user_id } from 'frontend/utils/session_account';

/* WHOSE ACCOUNT IS THE CACHED `self` RECORD, AND WHO IS SIGNED IN (utils/session_account.js, #1407). */
module('Unit | Utility | session account', function() {
  function storeWith(record) {
    return { peekRecord: function(type, id) { return (type === 'user' && id === 'self') ? record : null; } };
  }

  test('cached_self_is: the cached record\'s real id decides', function(assert) {
    assert.true(cached_self_is(storeWith(EmberObject.create({ global_id: '1_5' })), '1_5'));
    assert.false(cached_self_is(storeWith(EmberObject.create({ global_id: '1_6' })), '1_5'));
    assert.true(cached_self_is(storeWith(EmberObject.create({ _actual_id: '1_5' })), '1_5'), 'falls back to _actual_id');
  });

  test('cached_self_is: an account that cannot be told, or no signed-in id, is not theirs', function(assert) {
    assert.false(cached_self_is(storeWith(EmberObject.create({ global_id: 'self' })), '1_5'));
    assert.false(cached_self_is(storeWith(EmberObject.create({ global_id: '1_5' })), null));
  });

  test('cached_self_is: nothing cached counts only with or_none', function(assert) {
    assert.false(cached_self_is(storeWith(null), '1_5'));
    assert.true(cached_self_is(storeWith(null), '1_5', { or_none: true }));
    assert.true(cached_self_is({}, '1_5', { or_none: true }), 'a store without peekRecord holds nothing');
  });

  test('signed_in_user_id: this tab\'s session first, then the saved login', function(assert) {
    var stashes = function(auth) { return EmberObject.create({ get_object: function() { return auth; } }); };
    assert.strictEqual(signed_in_user_id(EmberObject.create({ user_id: '1_5' }), stashes({ user_id: '1_6' })), '1_5');
    assert.strictEqual(signed_in_user_id(EmberObject.create({ user_id: null }), stashes({ user_id: '1_6' })), '1_6');
    assert.strictEqual(signed_in_user_id(null, stashes(null)), null);
  });
});
