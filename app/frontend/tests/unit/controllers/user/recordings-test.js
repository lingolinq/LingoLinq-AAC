import * as QUnit from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import RecordingsController from 'frontend/controllers/user/recordings';
import Utils from 'frontend/utils/misc';
import modal from 'frontend/utils/modal';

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

QUnit.module('Unit | Controller | user/recordings edit and delete', function(hooks) {
  let controller, dialogs, open, all_pages, loads;
  const recording = (name) => EmberObject.create({ name: name });

  hooks.beforeEach(function() {
    dialogs = [];
    loads = 0;
    open = modal.open;
    modal.open = function(name, options) {
      const dialog = RSVP.defer();
      dialogs.push({ name: name, options: options, dialog: dialog });
      return dialog.promise;
    };
    all_pages = Utils.all_pages;
    Utils.all_pages = function() { loads++; return RSVP.resolve([]); };
    controller = RecordingsController.create({ appState: EmberObject.create(), session: EmberObject.create(), model: EmberObject.create({ id: '1_10' }) });
  });

  hooks.afterEach(function() {
    modal.open = open;
    Utils.all_pages = all_pages;
    controller.destroy();
  });

  const settle = async function(how, value) {
    const promise = dialogs[0].dialog;
    promise[how](value);
    await promise.promise.then(null, function() {});
    await RSVP.resolve();
  };

  QUnit.test('a saved edit keeps the list on screen instead of loading it again', async function(assert) {
    const list = [recording('a'), recording('b')];
    controller.set('recordings', list);
    controller.send('edit_sound', list[0]);
    assert.strictEqual(dialogs[0].name, 'edit-sound');
    await settle('resolve', { updated: true });
    assert.strictEqual(controller.get('recordings'), list);
    assert.strictEqual(loads, 0);
  });

  QUnit.test('a deleted recording leaves the list and the search results, and the rest stay', async function(assert) {
    const list = [recording('a'), recording('b')];
    list.forEach((r) => r.set('search_string', r.get('name')));
    controller.set('recordings', list);
    controller.set('search_string', 'a');
    controller.send('delete_sound', list[0]);
    assert.strictEqual(dialogs[0].name, 'confirm-delete-sound');
    await settle('resolve', { deleted: true });
    assert.deepEqual(controller.get('recordings').map((r) => r.get('name')), ['b']);
    assert.strictEqual(controller.get('filtered_recordings').length, 0);
    assert.strictEqual(loads, 0);
  });

  QUnit.test('a list that is still loading does not bring a deleted recording back', async function(assert) {
    const load = RSVP.defer(), deleted = recording('a'), kept = recording('b');
    let partial;
    Utils.all_pages = function(type, opts, show) { partial = show; return load.promise; };
    controller.load_recordings();
    partial([deleted]);
    controller.send('delete_sound', deleted);
    deleted.set('isDeleted', true);
    await settle('resolve', { deleted: true });
    partial([deleted, kept]);
    assert.deepEqual(controller.get('recordings').map((r) => r.get('name')), ['b']);
    load.resolve([deleted, kept]);
    await load.promise;
    assert.deepEqual(controller.get('recordings').map((r) => r.get('name')), ['b']);
  });

  QUnit.test('closing either dialog without finishing changes nothing and raises no error', async function(assert) {
    const list = [recording('a')], unhandled = [];
    const listen = function(err) { unhandled.push(err); };
    controller.set('recordings', list);
    RSVP.on('error', listen);
    try {
      for (const action of ['edit_sound', 'delete_sound']) {
        dialogs = [];
        controller.send(action, list[0]);
        await settle('reject', { reason: 'force close' });
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    } finally { RSVP.off('error', listen); }
    assert.deepEqual(unhandled, []);
    assert.strictEqual(controller.get('recordings'), list);
  });
});
