import { module, test } from 'qunit';
import { setupTest } from '../../helpers';

/* `enabled_protected_sources` (docs/task-management/2026-12-07_lessonpix-own-account.md) comes from the server
 * (lib/json_api/user.rb) and decides which symbol libraries the dialogs offer. Like the consent flags it is
 * response-only: never sent back, but kept in the offline local copy (persistence#convert_model_to_json stores the
 * serialized user as the whole local record), or a LessonPix-only user restored offline loses LessonPix again. */
module('Unit | Serializer | user enabled_protected_sources', function(hooks) {
  setupTest(hooks);

  test('the user record reads the list from the server payload', function(assert) {
    var store = this.owner.lookup('service:store');
    var payload = { user: { id: '1_4242', user_name: 'lpx_only', enabled_protected_sources: ['lessonpix'] } };
    store.push(store.serializerFor('user').normalizeSingleResponse(store, store.modelFor('user'), payload, '1_4242', 'findRecord'));
    assert.deepEqual(store.peekRecord('user', '1_4242').get('enabled_protected_sources'), ['lessonpix']);
  });

  test('the list is never sent to the server, and the offline local copy keeps it', function(assert) {
    var store = this.owner.lookup('service:store');
    var payload = { user: { id: '1_4243', user_name: 'lpx_offline', enabled_protected_sources: ['lessonpix'] } };
    store.push(store.serializerFor('user').normalizeSingleResponse(store, store.modelFor('user'), payload, '1_4243', 'findRecord'));
    var record = store.peekRecord('user', '1_4243');
    var serializer = store.serializerFor('user');
    var sent = serializer.serialize(record._createSnapshot(), { includeId: true });
    var local = serializer.serialize(record._createSnapshot(), { includeId: true, localCopy: true });
    assert.false('enabled_protected_sources' in sent, 'not sent');
    assert.deepEqual(local.enabled_protected_sources, ['lessonpix'], 'kept in the offline copy');
  });
});
