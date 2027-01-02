import * as QUnit from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import RecordingsController from 'frontend/controllers/user/recordings';
import Utils from 'frontend/utils/misc';

// The route keeps one controller and swaps its model (routes/user/recordings.js), so a list still loading for one
// person can finish on the next person's page. Each test waits only for its own loads: settled() would also wait for
// timers other tests leave behind.
QUnit.module('Unit | Controller | user/recordings load_recordings', function(hooks) {
  let controller, loads, all_pages;

  hooks.beforeEach(function(assert) {
    loads = [];
    all_pages = Utils.all_pages;
    Utils.all_pages = function(type, opts, partial) {
      const load = RSVP.defer();
      load.user_id = opts.user_id;
      load.partial = partial;
      loads.push(load);
      return load.promise;
    };
    controller = RecordingsController.create({ appState: EmberObject.create(), session: EmberObject.create(), model: EmberObject.create({ id: '1_10' }) });
    controller.load_recordings();
    controller.set('model', EmberObject.create({ id: '1_20' }));
    controller.load_recordings();
    assert.deepEqual(loads.map(function(l) { return l.user_id; }), ['1_10', '1_20'], 'one load for each person');
  });

  hooks.afterEach(function() {
    Utils.all_pages = all_pages;
    controller.destroy();
  });

  // The controller's own handlers were attached first, so they have run once this resolves.
  const finish = async function(load, recordings) { load.resolve(recordings); await load.promise; };

  QUnit.test('shows each page of the current list as it arrives', async function(assert) {
    loads[1].partial(['ben 1']);
    assert.deepEqual(controller.get('recordings'), ['ben 1']);
    await finish(loads[1], ['ben 1', 'ben 2']);
    assert.deepEqual(controller.get('recordings'), ['ben 1', 'ben 2']);
  });

  QUnit.test('ignores pages for the person who was open before', function(assert) {
    loads[0].partial(['ann 1']);
    assert.deepEqual(controller.get('recordings'), { loading: true });
    loads[1].partial(['ben 1']);
    loads[0].partial(['ann 1', 'ann 2']);
    assert.deepEqual(controller.get('recordings'), ['ben 1']);
  });

  QUnit.test('ignores the previous list when it finishes last', async function(assert) {
    await finish(loads[1], ['ben 1']);
    await finish(loads[0], ['ann 1']);
    assert.deepEqual(controller.get('recordings'), ['ben 1']);
  });

  QUnit.test('an error in the previous load does not replace the list', async function(assert) {
    await finish(loads[1], ['ben 1']);
    loads[0].reject({ error: 'test failure' });
    await loads[0].promise.then(null, function() { });
    assert.deepEqual(controller.get('recordings'), ['ben 1']);
  });

  QUnit.test('an error in the current load is shown', async function(assert) {
    loads[1].reject({ error: 'test failure' });
    await loads[1].promise.then(null, function() { });
    assert.deepEqual(controller.get('recordings'), { error: true });
  });
});
