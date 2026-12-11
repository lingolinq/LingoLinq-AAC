import { module, test } from 'qunit';
import RSVP from 'rsvp';
import EmberObject from '@ember/object';
import { settled } from '@ember/test-helpers';
import { setupTest } from '../../helpers';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';
import modal from 'frontend/utils/modal';

/* CONNECTING OR DISCONNECTING LESSONPIX CHANGES WHICH SYMBOL LIBRARIES THE USER MAY USE
 * (docs/task-management/2026-12-07_lessonpix-own-account.md). The server reports that on the user record
 * (`enabled_protected_sources`), but the profile page only reloaded the integration list after an add or a delete,
 * so the dialogs kept the old list until the record happened to refresh. After a LessonPix change the user is
 * refreshed: the session user through app state's refresh_session_user, anyone else (a supervisee's page) by
 * reloading that record. Other integrations leave the user alone. */
module('Unit | Controller | user/edit refreshes the user after a LessonPix change', function(hooks) {
  setupTest(hooks);
  hooks.afterEach(function() { restoreStubs(); });

  function setup(owner, own) {
    var t = { session_refreshes: 0, reloads: 0 };
    var me = EmberObject.create({ id: 'self', global_id: '1_7', user_name: 'example' });
    var kid = EmberObject.create({ id: '1_8', global_id: '1_8', user_name: 'kid' });
    [me, kid].forEach(function(u) {
      u.check_integrations = function() { return RSVP.resolve([]); };
      u.reload = function() { t.reloads++; return RSVP.resolve(u); };
    });
    var appState = EmberObject.create({ sessionUser: me, currentUser: me });
    appState.refresh_session_user = function() { t.session_refreshes++; return RSVP.resolve(me); };
    var controller = owner.factoryFor('controller:user/edit').create({
      appState: appState,
      load_webhooks: function() { }
    });
    controller.set('model', own ? me : kid);
    t.controller = controller;
    return t;
  }

  test('adding LessonPix to your own account refreshes the session user', async function(assert) {
    var t = setup(this.owner, true);
    stub(modal, 'open', function() { return RSVP.resolve({ added: true, integration_key: 'lessonpix' }); });
    t.controller.send('browse_tools', 'lessonpix');
    await settled();
    assert.strictEqual(t.session_refreshes, 1, 'refresh_session_user');
    assert.strictEqual(t.reloads, 0);
  });

  test("removing LessonPix from a supervisee's account reloads that record", async function(assert) {
    var t = setup(this.owner, false);
    stub(modal, 'open', function() { return RSVP.resolve({ deleted: true }); });
    t.controller.send('delete_integration', EmberObject.create({ id: '1_99', template_key: 'lessonpix' }));
    await settled();
    assert.strictEqual(t.reloads, 1, 'the supervisee record is reloaded');
    assert.strictEqual(t.session_refreshes, 1, "the session user's supervisee rows are refreshed too");
  });

  test('another integration leaves the user alone', async function(assert) {
    var t = setup(this.owner, true);
    stub(modal, 'open', function() { return RSVP.resolve({ added: true, integration_key: 'ifttt' }); });
    t.controller.send('browse_tools', null);
    await settled();
    stub(modal, 'open', function() { return RSVP.resolve({ deleted: true }); });
    t.controller.send('delete_integration', EmberObject.create({ id: '1_98', template_key: 'ifttt' }));
    await settled();
    assert.strictEqual(t.session_refreshes + t.reloads, 0);
  });
});
