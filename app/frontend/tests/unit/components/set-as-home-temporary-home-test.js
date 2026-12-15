import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { setupTest } from '../../helpers';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';
import LingoLinq from 'frontend/app';

/* A HOME BOARD CHOSEN ON PURPOSE IS NOT TEMPORARY (P11 round 3, F1: docs/task-management/2026-12-13_start-talking-at-once.md).
   "Start talking now" saves the library starter board as the home board until the person's own copy lands, and marks
   it as temporary on the device (utils/home_copy_follow.js mark_temporary_home). Set Home Board's "Use the Existing
   Board" can store that same board on purpose; the resume on app load must then leave it alone, so a deliberate choice
   of one's own home board forgets the mark (and the session's `home_copy_pending`). Someone else's home board leaves it. */
module('Unit | Component | set-as-home forgets a temporary home board', function(hooks) {
  setupTest(hooks);
  hooks.afterEach(function() { restoreStubs(); });

  var STARTER = { id: '1_100', key: 'lingolinq/vocal-flair-60' };

  function dialog(owner, userId) {
    var t = { data: { temporary_home: { user_id: '1_1', id: STARTER.id, key: STARTER.key } } };
    var me = EmberObject.create({ id: 'self', global_id: '1_1', user_name: 'example', supervisees: [], managed_orgs: [],
      known_supervisees: [{ id: '1_2', user_name: 'kid' }] });
    stub(LingoLinq.store, 'findRecord', function(type, id) {
      var u = EmberObject.create({ id: id, global_id: id === '1_2' ? '1_2' : '1_1', user_name: id === '1_2' ? 'kid' : 'example', preferences: {} });
      u.save = function() { return RSVP.resolve(u); };
      return RSVP.resolve(u);
    });
    t.appState = EmberObject.create({ sessionUser: me, label_locale: 'en', home_copy_pending: { id: STARTER.id, key: STARTER.key } });
    t.comp = owner.factoryFor('component:set-as-home').create({
      appState: t.appState,
      stashes: { get: function(k) { return t.data[k]; }, persist: function(k, v) { t.data[k] = v; } },
      modal: { getSettingsFor: function() { return null; }, close: function() {} },
      persistence: EmberObject.create({ online: false }),
      model: { board: EmberObject.create({ id: STARTER.id, key: STARTER.key, user_name: 'lingolinq' }), user_id: userId }
    });
    return t;
  }
  function settle() { return new RSVP.Promise(function(r) { setTimeout(r, 0); }); }

  test('your own home board, set to the library starter on purpose: the temporary mark and the session marker are cleared', async function(assert) {
    var t = dialog(this.owner);
    t.comp.send('set_as_home');
    await settle();
    assert.strictEqual(t.data.temporary_home, null, 'the resume on app load will leave it alone');
    assert.strictEqual(t.appState.get('home_copy_pending'), null, 'a running follow is superseded');
    t.comp.destroy();
  });

  test("a communicator's home board set by their supporter: the supporter's own mark is kept", async function(assert) {
    var t = dialog(this.owner, '1_2');
    t.comp.send('set_as_home');
    await settle();
    assert.deepEqual(t.data.temporary_home, { user_id: '1_1', id: STARTER.id, key: STARTER.key }, 'kept');
    assert.deepEqual(t.appState.get('home_copy_pending'), STARTER, 'kept');
    t.comp.destroy();
  });
});
