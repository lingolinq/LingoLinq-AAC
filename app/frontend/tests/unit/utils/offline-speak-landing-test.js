import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { saved_for_speak } from 'frontend/utils/offline_speak_landing';

/* Whether offline Speak with no board to open goes to Boards on This Device (utils/offline_speak_landing.js;
 * docs/task-management/2026-12-01_offline-speak-no-home-board.md). The dashboard tests cover the landings; these cover
 * the decision's edges with a plain store and device. */
module('Unit | Utility | offline speak landing', function() {
  var user = EmberObject.create({ user_name: 'larry', preferences: {}, stats: {} });
  var persistence = EmberObject.create({ sync_log: [], board_verdicts: null });
  var store = { peekRecord: function() { return null; }, push: function(doc) { return EmberObject.create(doc.data.attributes); } };
  var row = function(id, key, extra) { return { data: { id: id, raw: Object.assign({ id: id, key: key, name: key, user_name: key.split('/')[0] }, extra || {}) } }; };
  var device = function(rows) { return { find_all: function() { return RSVP.resolve(rows); } }; };

  test('a board of the person\'s own on the device: yes', async function(assert) {
    assert.true(await saved_for_speak(store, user, persistence, { me: 'larry', storage: device([row('1_1', 'larry/talk')]) }));
  });

  test('only a revoked board on the device: no (the view would not list it)', async function(assert) {
    assert.false(await saved_for_speak(store, user, persistence, { me: 'larry', storage: device([row('1_1', 'larry/talk', { revoked: true })]) }));
  });

  test('on a device not trusted, only another owner\'s board: no (it cannot open there)', async function(assert) {
    var raw = row('2_1', 'sam/talk');
    assert.false(await saved_for_speak(store, user, persistence, { me: 'larry', shared: true, storage: device([raw]) }));
  });

  test('a read still running after the wait counts as saved (a slow database is not a missing board)', async function(assert) {
    var slow = { find_all: function() { return new RSVP.Promise(function() { }); } };
    assert.true(await saved_for_speak(store, user, persistence, { me: 'larry', storage: slow, wait_ms: 20 }));
  });
});
