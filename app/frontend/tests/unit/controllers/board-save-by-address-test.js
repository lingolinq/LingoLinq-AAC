import { module, test } from 'qunit';
import { setupTest } from 'frontend/tests/helpers';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { settled, waitUntil } from '@ember/test-helpers';
import modal from 'frontend/utils/modal';
import editManager from 'frontend/utils/edit_manager';
import { queryLog } from 'frontend/tests/helpers/ember_helper';

/* #1399 section 1, through the Basic page's own Save (controllers/board/index.js saveButtonChanges).
 * Scot's repro: a board opened by its address, a picture changed in Button Settings, Save. The
 * board cache had also pushed the board under its numeric id, so the save rejected after the server
 * saved: the red "Failed to save board" showed, and the success branch (the image_urls merge, the
 * update_visibility_downstream reset, process_for_displaying) never ran. editManager and the modal
 * are replaced through their exact descriptors and put back (testing-frontend.md section 5). */
module('Unit | Controller | board Save of a board loaded by its address', function(hooks) {
  setupTest(hooks);

  var descriptors, calls;
  function replace(obj, name, fn) {
    descriptors.push({obj: obj, name: name, desc: Object.getOwnPropertyDescriptor(obj, name)});
    Object.defineProperty(obj, name, {value: fn, writable: true, configurable: true, enumerable: true});
  }

  hooks.beforeEach(function() {
    descriptors = [];
    calls = {errors: [], displayed: 0};
    queryLog.fixtures = [];
    replace(editManager, 'process_for_saving', function() {
      return {buttons: [{id: 1, label: 'apple', image_id: '1_img_new'}], grid: {rows: 1, columns: 1, order: [[1]]}};
    });
    replace(editManager, 'process_for_displaying', function() { calls.displayed++; });
    replace(modal, 'error', function(msg) { calls.errors.push(msg); });
    replace(modal, 'notice', function() { });
  });

  hooks.afterEach(function() {
    descriptors.reverse().forEach(function(d) {
      if(d.desc) { Object.defineProperty(d.obj, d.name, d.desc); } else { delete d.obj[d.name]; }
    });
  });

  function basic_controller(owner, board) {
    var appState = EmberObject.create({
      edit_mode: true,
      currentUser: EmberObject.create({id: 'test-user'}),
      currentBoardState: null,
      board_virtual_dom: EmberObject.create({}), // the controller's redraw writes into it
      toggle_mode: function() { }
    });
    var controller = owner.factoryFor('controller:board/index').create({appState: appState});
    // Rendering is not under test: processButtons and the redraw observer need a live board page.
    controller.processButtons = function() { };
    controller.redraw = function() { };
    controller.set('model', board);
    // The picture just chosen in Button Settings: in ordered_buttons, not yet in image_urls.
    controller.set('ordered_buttons', [[EmberObject.create({id: 1, image_id: '1_img_new', local_image_url: 'https://example.com/green-apple.png'})]]);
    return controller;
  }

  test('a picture change saves with no error, and the new picture is kept', async function(assert) {
    var store = this.owner.lookup('service:store');
    var board = store.push({ data: { id: 'example/apples', type: 'board', attributes: {
      key: 'example/apples', name: 'Apples', _actual_id: '1_20', image_urls: {}, update_visibility_downstream: true } } });
    store.push(store.normalize('board', { id: '1_20', key: 'example/apples', name: 'Apples' }));
    queryLog.defineFixture({
      method: 'PUT',
      type: 'board',
      compare: function(s) { return (s.id || (s.get && s.get('id'))) == 'example/apples'; },
      // The server's answer can omit a just-added picture's URL; the success branch merges it back.
      response: RSVP.resolve({ board: { id: '1_20', key: 'example/apples', name: 'Apples', image_urls: {} } })
    });

    var controller = basic_controller(this.owner, board);
    controller.saveButtonChanges();
    await waitUntil(function() { return calls.displayed > 0 || calls.errors.length > 0; }, {timeout: 3000}).catch(function() {});
    await settled();

    assert.deepEqual(calls.errors, [], 'no "Failed to save board"');
    assert.strictEqual(calls.displayed, 1, 'the success branch ran process_for_displaying');
    assert.strictEqual(board.get('image_urls.1_img_new'), 'https://example.com/green-apple.png', 'the new picture is kept');
    assert.false(board.get('update_visibility_downstream'), 'the visibility flag is reset');
    assert.strictEqual(board.id, 'example/apples');
    controller.destroy();
  });
});
