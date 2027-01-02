import * as QUnit from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { setupTest } from '../../../helpers';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';
import Log from 'frontend/models/log';
import modal from 'frontend/utils/modal';

// Opening the imported log changes route, and every route change closes the open dialog (services/app-state.js), so a
// note typed while the import ran was lost.
QUnit.module('Unit | Controller | user/logs import', function(hooks) {
  setupTest(hooks);
  let controller, open_dialog, visited, lists, messages;

  hooks.beforeEach(function() {
    open_dialog = null;
    visited = [];
    lists = [];
    messages = [];
    stub(modal, 'is_open', function(name) { return name ? name === open_dialog : !!open_dialog; });
    stub(modal, 'success', function(message) { messages.push(message); });
    controller = this.owner.factoryFor('controller:user/logs').create({
      model: EmberObject.create({ id: '1_10', user_name: 'tester' }),
      router: { transitionTo: function() { visited.push(Array.from(arguments)); } },
      store: { query: function(type, args) { lists.push([type, args.user_id]); return RSVP.resolve([]); } }
    });
  });

  hooks.afterEach(function() {
    restoreStubs();
  });

  const import_logs = async function(logs) {
    const done = RSVP.resolve(logs);
    stub(Log, 'import', function() { return done; });
    controller.send('import', {});
    await done;
  };

  QUnit.test('opens the log when one was imported', async function(assert) {
    await import_logs(['1_700']);
    assert.deepEqual(visited, [['user.log', 'tester', '1_700']]);
    assert.deepEqual(lists, []);
  });

  QUnit.test('stays on the page while a dialog is open, and says the import finished', async function(assert) {
    open_dialog = 'record-note';
    await import_logs(['1_700']);
    assert.deepEqual(visited, []);
    assert.deepEqual(lists, [['log', '1_10']], 'the list is loaded again, with the new log');
    assert.deepEqual(messages, ['Your logs have been imported!']);
  });
});
