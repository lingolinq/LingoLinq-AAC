import { module, test } from 'qunit';
import { setupTest } from 'frontend/tests/helpers';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { settled, waitUntil } from '@ember/test-helpers';
import modal from 'frontend/utils/modal';
import editManager from 'frontend/utils/edit_manager';
import boardDetailCache from 'frontend/utils/board_detail_cache';
import { queryLog } from 'frontend/tests/helpers/ember_helper';

/* A Basic-page Save (controllers/board/index.js saveButtonChanges) must drop the board's copy in the in-memory board
 * cache, as a Modern save does. Both pages read that cache first on the next open and push its copy into the store
 * (routes/user/board-alt.js:43-46, routes/user/board-detail.js:145-146), so a copy from before the save would replace
 * the saved board for up to 5 minutes. Folder boards the server changed in the same save (cascade_invalidations, read by
 * the Modern save at controllers/user/board-detail.js:6312-6319) are dropped too. editManager and the modal are replaced
 * through their exact descriptors and put back (testing-frontend.md section 5). */
module('Unit | Controller | board Save drops the board cache copy', function(hooks) {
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
    boardDetailCache.clear();
    replace(editManager, 'process_for_saving', function() {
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
      toggle_mode: function() { }
    });
    var controller = owner.factoryFor('controller:board/index').create({appState: appState});
    controller.processButtons = function() { };
    controller.redraw = function() { };
    controller.set('model', board);
    controller.set('ordered_buttons', [[EmberObject.create({id: 1})]]);
    return controller;
  }

  test('the saved board and the folders the server changed leave the cache; other boards stay', async function(assert) {
    var store = this.owner.lookup('service:store');
    var board = store.push({ data: { id: 'example/apples', type: 'board', attributes: {
      key: 'example/apples', name: 'Apples', _actual_id: '1_20', image_urls: {} } } });
    // Copies cached before the save: the board under its address and its numeric id, a folder the save will change on
    // the server, and an unrelated board.
    boardDetailCache.set({ id: '1_20', key: 'example/apples', name: 'Apples', buttons: [{id: 1, label: 'old apple'}] });
    boardDetailCache.set({ id: '1_30', key: 'example/fruit', name: 'Fruit', buttons: [] });
    boardDetailCache.set({ id: '1_99', key: 'example/other', name: 'Other', buttons: [] });
    queryLog.defineFixture({
      method: 'PUT',
      type: 'board',
      compare: function(s) { return (s.id || (s.get && s.get('id'))) == 'example/apples'; },
      response: RSVP.resolve({ board: { id: '1_20', key: 'example/apples', name: 'Apples', image_urls: {},
        cascade_invalidations: [{ id: '1_30', key: 'example/fruit' }] } })
    });

    var controller = basic_controller(this.owner, board);
    controller.saveButtonChanges();
    await waitUntil(function() { return calls.displayed > 0 || calls.errors.length > 0; }, {timeout: 3000}).catch(function() {});
    await settled();

    assert.deepEqual(calls.errors, [], 'the save succeeded');
    assert.strictEqual(boardDetailCache.peek('example/apples'), null, 'the saved board is gone by address');
    assert.strictEqual(boardDetailCache.peek('1_20'), null, 'the saved board is gone by numeric id');
    assert.strictEqual(boardDetailCache.peek('example/fruit'), null, 'the folder the server changed is gone');
    assert.ok(boardDetailCache.peek('example/other'), 'an unrelated board stays cached');
    controller.destroy();
  });

  test('a failed save leaves the cache as it was', async function(assert) {
    var store = this.owner.lookup('service:store');
    var board = store.push({ data: { id: 'example/apples', type: 'board', attributes: {
      key: 'example/apples', name: 'Apples', _actual_id: '1_20', image_urls: {} } } });
    boardDetailCache.set({ id: '1_20', key: 'example/apples', name: 'Apples', buttons: [] });
    queryLog.defineFixture({
      method: 'PUT',
      type: 'board',
      compare: function(s) { return (s.id || (s.get && s.get('id'))) == 'example/apples'; },
      response: RSVP.reject({ error: 'server down' })
    });

    var controller = basic_controller(this.owner, board);
    controller.saveButtonChanges();
    await waitUntil(function() { return calls.displayed > 0 || calls.errors.length > 0; }, {timeout: 3000}).catch(function() {});
    await settled();

    assert.strictEqual(calls.errors.length, 1, 'the save failed');
    assert.ok(boardDetailCache.peek('example/apples'), 'the server copy is still cached, since the server did not change');
    controller.destroy();
  });
});
