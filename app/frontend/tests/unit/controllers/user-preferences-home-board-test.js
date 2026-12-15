import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import { setupTest } from 'frontend/tests/helpers';

/* P11 round 2 (docs/task-management/2026-12-13_start-talking-at-once.md): the preferences page keeps a snapshot of the
   preferences from when it opened, and saved every object-valued one from it. "Start talking now" saves the library
   starter as the home board and later replaces it with the person's own copy; saving Preferences (or leaving the page,
   which autosaves) put the library board back. The home board is now written only when it was changed on the page,
   compared by id and key. */
module('Unit | Controller | user/preferences home board', function(hooks) {
  setupTest(hooks);

  var LIBRARY = { id: '1_100', key: 'lingolinq/vocal-flair-60' };
  var COPY = { id: '1_60', key: 'aiden/vocal-flair-60' };

  function controllerFor(owner, pendingHome) {
    var saved = {};
    var controller = owner.lookup('controller:user/preferences');
    var model = EmberObject.create({
      id: '1_7',
      // The home board on the record now: the copy, set after the page opened.
      preferences: { device: {}, progress: {}, home_board: Object.assign({}, COPY) },
      save: function() {
        saved.home_board = this.get('preferences.home_board');
        // Left pending: the assertions are about what the save sends, not what follows it.
        return new Promise(function() {});
      }
    });
    controller.set('model', model);
    // The page's snapshot: the library board, as separate objects (as setup's JSON round trip makes them).
    controller.set('original_preferences', { device: { voice: {} }, home_board: Object.assign({}, LIBRARY) });
    controller.set('pending_preferences', { device: { voice: {} }, home_board: Object.assign({}, pendingHome) });
    return { controller: controller, saved: saved };
  }

  test('a home board not changed on the page is not written back from the snapshot', function(assert) {
    var t = controllerFor(this.owner, LIBRARY);
    t.controller.send('savePreferences', true);
    assert.deepEqual(t.saved.home_board, COPY, 'the copy set meanwhile is kept');
  });

  test('a home board changed on the page is written', function(assert) {
    var t = controllerFor(this.owner, LIBRARY);
    t.controller.send('clear_home');
    t.controller.send('savePreferences', true);
    assert.deepEqual(t.saved.home_board, { id: 'none' }, 'Clear Home Board still saves');
    var u = controllerFor(this.owner, { id: '1_5', key: 'aiden/other' });
    u.controller.send('savePreferences', true);
    assert.deepEqual(u.saved.home_board, { id: '1_5', key: 'aiden/other' }, 'another board');
  });
});
