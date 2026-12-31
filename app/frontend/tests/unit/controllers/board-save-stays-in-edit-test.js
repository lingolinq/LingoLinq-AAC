import { module, test } from 'qunit';
import { setupTest } from 'frontend/tests/helpers';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { settled, waitUntil } from '@ember/test-helpers';
import modal from 'frontend/utils/modal';
import editManager from 'frontend/utils/edit_manager';
import boardDetailCache from 'frontend/utils/board_detail_cache';
import { queryLog } from 'frontend/tests/helpers/ember_helper';

/* A Basic-page Save (controllers/board/index.js saveButtonChanges) must leave edit mode only once the server has
 * taken the board, as the Modern page does (controllers/user/board-detail.js finish()). Leaving first showed a
 * refused edit as saved and lost it on reload (reproduced on production, task log
 * docs/task-management/2026-12-13_classic-board-save-failure.md). The appState stub's toggle_mode really toggles
 * edit_mode, as services/app-state.js toggle_mode does, so a second toggle is visible. editManager and the modal are
 * replaced through their exact descriptors and put back (testing-frontend.md section 5). */
module('Unit | Controller | board Save leaves edit mode only after the server confirms', function(hooks) {
  setupTest(hooks);

  var descriptors, calls;
  function replace(obj, name, fn) {
    descriptors.push({obj: obj, name: name, desc: Object.getOwnPropertyDescriptor(obj, name)});
    Object.defineProperty(obj, name, {value: fn, writable: true, configurable: true, enumerable: true});
  }

  hooks.beforeEach(function() {
    descriptors = [];
    calls = {errors: [], displayed: 0, toggles: 0, puts: 0, serialized: 0};
    queryLog.fixtures = [];
    boardDetailCache.clear();
    replace(editManager, 'process_for_saving', function() {
      calls.serialized++;
      return {buttons: [{id: 1, label: 'apple'}], grid: {rows: 1, columns: 1, order: [[1]]}};
    });
    replace(editManager, 'process_for_displaying', function() { calls.displayed++; });
    replace(modal, 'error', function(msg) { calls.errors.push(msg); });
    replace(modal, 'notice', function() { });
  });

  hooks.afterEach(function() {
    queryLog.fixtures = [];
    boardDetailCache.clear();
    descriptors.reverse().forEach(function(d) {
      if(d.desc) { Object.defineProperty(d.obj, d.name, d.desc); } else { delete d.obj[d.name]; }
    });
  });

  function basic_controller(owner, board) {
    var appState = EmberObject.create({
      edit_mode: true,
      currentUser: EmberObject.create({id: 'test-user'}),
      currentBoardState: null,
      board_virtual_dom: EmberObject.create({}),
      toggle_mode: function(mode) {
        calls.toggles++;
        if(mode == 'edit') { this.set('edit_mode', !this.get('edit_mode')); }
      }
    });
    var controller = owner.factoryFor('controller:board/index').create({appState: appState});
    controller.processButtons = function() { };
    controller.redraw = function() { };
    controller.set('model', board);
    controller.set('ordered_buttons', [[EmberObject.create({id: 1})]]);
    return controller;
  }

  function push_board(owner) {
    return owner.lookup('service:store').push({ data: { id: 'example/apples', type: 'board', attributes: {
      key: 'example/apples', name: 'Apples', _actual_id: '1_20', image_urls: {} } } });
  }

  function put_fixture(response) {
    queryLog.defineFixture({
      method: 'PUT',
      type: 'board',
      compare: function(s) {
        var match = (s.id || (s.get && s.get('id'))) == 'example/apples';
        if(match) { calls.puts++; }
        return match;
      },
      response: response
    });
  }

  test('a refused save keeps the person in edit mode with the failure shown', async function(assert) {
    put_fixture(RSVP.reject({ error: 'refused' }));
    var controller = basic_controller(this.owner, push_board(this.owner));
    controller.saveButtonChanges();
    await waitUntil(function() { return calls.errors.length > 0; }, {timeout: 3000}).catch(function() {});
    await settled();

    assert.strictEqual(calls.errors.length, 1, 'the failure is shown');
    assert.true(controller.get('appState.edit_mode'), 'still in edit mode, so the edit is not shown as saved');
    assert.false(!!controller.get('board_saving'), 'the saving state is cleared');
    controller.destroy();
  });

  test('a saved board leaves edit mode once', async function(assert) {
    put_fixture(RSVP.resolve({ board: { id: '1_20', key: 'example/apples', name: 'Apples', image_urls: {} } }));
    var controller = basic_controller(this.owner, push_board(this.owner));
    controller.saveButtonChanges();
    await waitUntil(function() { return calls.displayed > 0 || calls.errors.length > 0; }, {timeout: 3000}).catch(function() {});
    await settled();

    assert.deepEqual(calls.errors, [], 'the save succeeded');
    assert.false(controller.get('appState.edit_mode'), 'edit mode is closed');
    assert.strictEqual(calls.toggles, 1, 'edit mode was toggled exactly once');
    assert.false(!!controller.get('board_saving'), 'the saving state is cleared');
    controller.destroy();
  });

  test('a second Save while the first is still on its way sends nothing', async function(assert) {
    var answer;
    put_fixture(new RSVP.Promise(function(resolve) { answer = resolve; }));
    var controller = basic_controller(this.owner, push_board(this.owner));
    controller.saveButtonChanges();
    assert.true(!!controller.get('board_saving'), 'the saving state is on as soon as Save is pressed');
    await waitUntil(function() { return calls.puts > 0; }, {timeout: 3000}).catch(function() {});

    assert.true(!!controller.get('board_saving'), 'the saving state is on while the server has not answered');
    assert.true(controller.get('appState.edit_mode'), 'still in edit mode while the server has not answered');
    controller.saveButtonChanges();
    assert.strictEqual(calls.serialized, 1, 'the second Save did not serialize the board again');
    assert.strictEqual(calls.toggles, 0, 'edit mode was not toggled');

    answer({ board: { id: '1_20', key: 'example/apples', name: 'Apples', image_urls: {} } });
    await waitUntil(function() { return calls.displayed > 0 || calls.errors.length > 0; }, {timeout: 3000}).catch(function() {});
    await settled();
    assert.strictEqual(calls.puts, 1, 'only one save reached the server');
    assert.deepEqual(calls.errors, [], 'and it succeeded');
    assert.false(controller.get('appState.edit_mode'), 'edit mode closes when the server answers');
    assert.strictEqual(calls.toggles, 1, 'and only once');
    controller.destroy();
  });

  test('a save that lands after edit mode was already closed does not reopen it', async function(assert) {
    var answer;
    put_fixture(new RSVP.Promise(function(resolve) { answer = resolve; }));
    var controller = basic_controller(this.owner, push_board(this.owner));
    controller.saveButtonChanges();
    await waitUntil(function() { return calls.puts > 0; }, {timeout: 3000}).catch(function() {});
    controller.set('appState.edit_mode', false);

    answer({ board: { id: '1_20', key: 'example/apples', name: 'Apples', image_urls: {} } });
    await waitUntil(function() { return calls.displayed > 0 || calls.errors.length > 0; }, {timeout: 3000}).catch(function() {});
    await settled();
    assert.strictEqual(calls.puts, 1, 'the save reached the server');
    assert.deepEqual(calls.errors, [], 'and succeeded');
    assert.strictEqual(calls.displayed, 1, 'the success path ran');
    assert.strictEqual(calls.toggles, 0, 'toggle_mode was not called, so edit mode stays closed');
    assert.false(controller.get('appState.edit_mode'));
    controller.destroy();
  });
});

/* The Basic toolbar's Cancel, Undo, Redo and Edit Name & Details are native buttons the keyboard still reaches while
 * the saving overlay holds the pointer (templates/application.hbs). Each would change the board while it is with the
 * server: Cancel rolls the saving record back, Undo restores older buttons onto it. */
module('Unit | Controller | application Basic toolbar waits for a Save', function(hooks) {
  setupTest(hooks);

  var descriptors;
  function replace(obj, name, fn) {
    descriptors.push({obj: obj, name: name, desc: Object.getOwnPropertyDescriptor(obj, name)});
    Object.defineProperty(obj, name, {value: fn, writable: true, configurable: true, enumerable: true});
  }
  hooks.beforeEach(function() { descriptors = []; });
  hooks.afterEach(function() {
    descriptors.reverse().forEach(function(d) {
      if(d.desc) { Object.defineProperty(d.obj, d.name, d.desc); } else { delete d.obj[d.name]; }
    });
  });

  function run(owner, saving) {
    var calls = [];
    replace(editManager, 'undo', function() { calls.push('undo'); });
    replace(editManager, 'redo', function() { calls.push('redo'); });
    replace(modal, 'open', function(name) { calls.push('open ' + name); return RSVP.resolve(); });
    // load_button_set: the controller's update_level_buttons observer (controllers/application.js update_level_buttons) reads it when board is set.
    var model = { rollbackAttributes: function() { calls.push('rollback'); }, load_button_set: function() { return RSVP.reject(); } };
    var controller = owner.factoryFor('controller:application').create({appState: EmberObject.create({edit_mode: true})});
    controller.set('board', EmberObject.create({ board_saving: saving, model: model, processButtons: function() { } }));
    controller.toggleMode = function() { calls.push('toggle'); };
    ['resetBoard', 'undoEdit', 'redoEdit', 'editBoardDetails'].forEach(function(a) { controller.actions[a].call(controller); });
    controller.destroy();
    return calls;
  }

  test('while a Save is with the server they do nothing', function(assert) {
    assert.deepEqual(run(this.owner, true), []);
  });

  test('otherwise they work as before', function(assert) {
    assert.deepEqual(run(this.owner, false), ['toggle', 'rollback', 'undo', 'redo', 'open edit-board-details']);
  });
});

/* While a Basic save is out the page is still in edit mode, and its board buttons are keyboard links (templates/board
 * /index.hbs, tabindex 0; utils/raw_events.js acts on Enter and Space in edit mode too). An edit made then was lost
 * when the save landed. Modern hides its grid while saving (components/board-detail-grid.hbs,
 * md-board-detail-grid--hidden); Basic now does the same, which also takes the buttons out of the tab order. */
module('Unit | Controller | board grid is hidden while a Save is out', function(hooks) {
  setupTest(hooks);

  test('the board carries the hidden class only while board_saving is set', function(assert) {
    var appState = EmberObject.create({ edit_mode: true, currentUser: EmberObject.create({ preferences: {} }) });
    var controller = this.owner.factoryFor('controller:board/index').create({ appState: appState });
    var hidden = function() { return controller.get('display_class').split(' ').indexOf('md-board-detail-grid--hidden') !== -1; };
    assert.false(hidden(), 'shown before Save');
    controller.set('board_saving', true);
    assert.true(hidden(), 'hidden while the save is out');
    controller.set('board_saving', false);
    assert.false(hidden(), 'shown again once the server answered');
    controller.destroy();
  });
});

/* Grid +/-, Ideas and the Button Stash sit on the same toolbar, so the keyboard reaches them during a Save too
 * (templates/application.hbs; the Grid +/- menu opens with the arrow keys). A change made there went into
 * ordered_buttons after the request was built and was dropped without a word when the save landed
 * (controllers/board/index.js finish_basic_save, then editManager.process_for_displaying). */
module('Unit | Controller | application Basic toolbar board changes wait for a Save', function(hooks) {
  setupTest(hooks);

  var descriptors;
  function replace(obj, name, fn) {
    descriptors.push({obj: obj, name: name, desc: Object.getOwnPropertyDescriptor(obj, name)});
    Object.defineProperty(obj, name, {value: fn, writable: true, configurable: true, enumerable: true});
  }
  hooks.beforeEach(function() { descriptors = []; });
  hooks.afterEach(function() {
    descriptors.reverse().forEach(function(d) {
      if(d.desc) { Object.defineProperty(d.obj, d.name, d.desc); } else { delete d.obj[d.name]; }
    });
  });

  function run(owner, saving) {
    var calls = [];
    replace(editManager, 'modify_size', function(type, action) { calls.push('modify_size ' + type + ' ' + action); });
    replace(editManager, 'clear_paint_mode', function() { calls.push('clear_paint_mode'); });
    replace(modal, 'open', function(name) { calls.push('open ' + name); return RSVP.resolve(); });
    // load_button_set: the controller's update_level_buttons observer (controllers/application.js update_level_buttons) reads it when board is set.
    var model = { load_button_set: function() { return RSVP.reject(); } };
    var controller = owner.factoryFor('controller:application').create({appState: EmberObject.create({edit_mode: true})});
    controller.set('board', EmberObject.create({ board_saving: saving, model: model, processButtons: function() { } }));
    controller.actions.modifyGrid.call(controller, 'add', 'row', 'bottom');
    controller.actions.openButtonStash.call(controller);
    controller.actions.suggestions.call(controller);
    controller.destroy();
    return calls;
  }

  test('while a Save is with the server they do nothing', function(assert) {
    assert.deepEqual(run(this.owner, true), []);
  });

  test('otherwise they work as before', function(assert) {
    assert.deepEqual(run(this.owner, false), ['modify_size row add', 'clear_paint_mode', 'open button-stash', 'open button-suggestions']);
  });
});
