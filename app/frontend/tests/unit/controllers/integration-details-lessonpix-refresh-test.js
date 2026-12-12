import { module, test } from 'qunit';
import RSVP from 'rsvp';
import EmberObject from '@ember/object';
import { settled } from '@ember/test-helpers';
import { setupTest } from '../../helpers';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';
import modal from 'frontend/utils/modal';
import { standInGlobals } from 'frontend/tests/helpers/stand-in-globals';

/* REMOVING LESSONPIX FROM THE INTEGRATION DETAILS DIALOG (docs/task-management/2026-12-07_lessonpix-own-account.md).
 * The same refresh as the profile page's delete (tests/unit/controllers/user-edit-lessonpix-refresh-test.js), from the
 * dialog opened on one integration: after LessonPix is removed the user's record carries a different
 * `enabled_protected_sources`, so the session user is refreshed through app state, anyone else's record is reloaded,
 * and another integration leaves the user alone. The controller reads app state through utils/app_state, which
 * forwards to the LingoLinq.appState global, so that global gets a stand-in holding the caller. */
module('Unit | Controller | integration-details refreshes the user after removing LessonPix', function(hooks) {
  setupTest(hooks);
  standInGlobals(hooks, { appState: () => EmberObject.create({ sessionUser: null }) });
  hooks.afterEach(function() { restoreStubs(); });

  function setup(owner, appState, own, templateKey) {
    var t = { session_refreshes: 0, reloads: 0 };
    var me = EmberObject.create({ id: 'self', global_id: '1_7', user_name: 'example' });
    var kid = EmberObject.create({ id: '1_8', global_id: '1_8', user_name: 'kid' });
    [me, kid].forEach(function(u) {
      u.check_integrations = function() { return RSVP.resolve([]); };
      u.reload = function() { t.reloads++; return RSVP.resolve(u); };
    });
    appState.set('sessionUser', me);
    appState.refresh_session_user = function() { t.session_refreshes++; return RSVP.resolve(me); };
    stub(modal, 'open', function() { return RSVP.resolve({ deleted: true }); });
    var controller = owner.factoryFor('controller:integration-details').create();
    controller.set('model', { user: own ? me : kid, integration: EmberObject.create({ id: '1_99', template_key: templateKey }) });
    t.controller = controller;
    return t;
  }

  test('removing LessonPix from your own account refreshes the session user', async function(assert) {
    var t = setup(this.owner, this.standIns.appState, true, 'lessonpix');
    t.controller.send('delete_integration');
    await settled();
    assert.strictEqual(t.session_refreshes, 1, 'refresh_session_user');
    assert.strictEqual(t.reloads, 0);
  });

  test("removing LessonPix from a supervisee's account reloads that record", async function(assert) {
    var t = setup(this.owner, this.standIns.appState, false, 'lessonpix');
    t.controller.send('delete_integration');
    await settled();
    assert.strictEqual(t.reloads, 1, 'the supervisee record is reloaded');
    assert.strictEqual(t.session_refreshes, 1, "the session user's supervisee rows are refreshed too");
  });

  test('removing another integration leaves the user alone', async function(assert) {
    var t = setup(this.owner, this.standIns.appState, true, 'ifttt');
    t.controller.send('delete_integration');
    await settled();
    assert.strictEqual(t.session_refreshes + t.reloads, 0);
  });
});
