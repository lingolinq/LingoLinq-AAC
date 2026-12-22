import { module, test } from 'qunit';
import { setupTest } from 'frontend/tests/helpers';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { settled } from '@ember/test-helpers';
import modalUtil from 'frontend/utils/modal';
import editManager from 'frontend/utils/edit_manager';

// After Batch Recording closes outside edit mode, Board Actions reloads the board to show the
// recordings saved on it, but only once those saves have settled (batch-recording.js
// track_button_save), or the reload could read the board before the last save landed.
module('Unit | Component | board-actions batch recording', function(hooks) {
  setupTest(hooks);
  var saved_open, prior_controller;
  hooks.beforeEach(function() {
    saved_open = modalUtil.open;
    prior_controller = editManager.controller;
    editManager.controller = null;
  });
  hooks.afterEach(function() {
    modalUtil.open = saved_open;
    editManager.controller = prior_controller;
  });

  test('waits for the button saves before it reloads the board', async function(assert) {
    var reloads = 0;
    var board = EmberObject.create({
      reload: function() { reloads++; return RSVP.resolve(this); },
      load_button_set: function() { return RSVP.resolve(); }
    });
    var closed = RSVP.defer();
    var save = RSVP.defer();
    modalUtil.open = function(template, options) {
      options.button_saves = [save.promise];
      return closed.promise;
    };
    var component = this.owner.factoryFor('component:board-actions').create();
    // init takes its model from the modal service's settings first (board-actions.js init)
    component.set('model', {board: board});
    component.set('appState', EmberObject.create({edit_mode: false, currentUser: EmberObject.create({id: '1_1'})}));
    component.send('batch_recording');
    closed.resolve();
    await settled();
    assert.strictEqual(reloads, 0, 'not while a save is still running');
    save.resolve();
    await settled();
    assert.strictEqual(reloads, 1, 'once it settled');
    component.destroy();
  });
});
