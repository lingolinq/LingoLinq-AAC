import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import { setupTest } from '../../helpers';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';
import modal from 'frontend/utils/modal';
import RSVP from 'rsvp';
import editManager from 'frontend/utils/edit_manager';

/* THE COPY DRAWER CAN BRING BACK THE DETAILS (KAN-31). A copy sent to the bottom-right drawer showed only a bar and a
 * percent. The drawer now has a Details button that opens copy-progress-details: the same copy's progress, with what it
 * is doing in words (utils/copy_status_text.js). It reads the copy-progress service, the one place a backgrounded
 * copy reports to (the window that started it is gone), and when the copy ends it shows the result with Open Board. */
module('Unit | Component | copy drawer details', function(hooks) {
  setupTest(hooks);
  hooks.afterEach(function() { restoreStubs(); });

  test('the service keeps the reported detail for the copy that owns the drawer, and clears it with the copy', function(assert) {
    var s = this.owner.lookup('service:copy-progress');
    var first = s.minimize({ board_key: 'a/b' });
    s.progress(first, 40, { sub_status: 'copying_boards', minutes_estimate: 2 });
    assert.deepEqual(s.get('detail'), { sub_status: 'copying_boards', minutes_estimate: 2 });
    var second = s.minimize({ board_key: 'c/d' });
    assert.strictEqual(s.get('detail'), null, 'a new copy starts with no detail');
    s.progress(first, 90, { sub_status: 'relinking_boards' });
    assert.strictEqual(s.get('detail'), null, 'a superseded copy cannot write it');
    s.progress(second, 10, { sub_status: 'copying_boards' });
    s.complete(second, 'Copy created!', { id: '1_9', key: 'me/d' });
    assert.strictEqual(s.get('detail'), null, 'cleared when the copy ends');
  });

  test("the drawer's Details opens the details window", function(assert) {
    var opened = [];
    stub(modal, 'open', function(template) { opened.push(template); });
    var drawer = this.owner.factoryFor('component:copy-progress-drawer').create();
    drawer.onDetails();
    assert.deepEqual(opened, ['copy-progress-details']);
    drawer.destroy();
  });

  test('the details window shows the live percent and what the copy is doing', function(assert) {
    var s = this.owner.lookup('service:copy-progress');
    var token = s.minimize({ board_key: 'a/b' });
    s.progress(token, 55, { sub_status: 'copying a/b, 4 left' });
    var details = this.owner.factoryFor('component:copy-progress-details').create();
    assert.strictEqual(details.get('copy_progress.percent'), 55);
    assert.strictEqual(details.get('status_text'), 'Copying the boards: 4 left');
    s.progress(token, 80, { sub_status: 'relinking_boards' });
    assert.strictEqual(details.get('status_text'), 'Connecting the copied boards...', 'follows the copy as it runs');
    details.destroy();
  });

  test('when the copy ends, Open Board opens the copy, clears the drawer and closes the window', function(assert) {
    var s = this.owner.lookup('service:copy-progress');
    var token = s.minimize({ board_key: 'a/b' });
    s.complete(token, 'Copy created!', { id: '1_9', key: 'me/b' });
    var jumped = [];
    var closed = 0;
    stub(modal, 'close', function() { closed++; });
    var details = this.owner.factoryFor('component:copy-progress-details').create({
      appState: EmberObject.create({ jump_to_board: function(b) { jumped.push(b); } })
    });
    details.onOpen();
    assert.deepEqual(jumped, [{ id: '1_9', key: 'me/b' }]);
    assert.strictEqual(s.get('status'), null, 'drawer cleared');
    assert.strictEqual(closed, 1, 'window closed');
    details.destroy();
  });

  test('Keep working closes the window and leaves the copy running in the drawer', function(assert) {
    var s = this.owner.lookup('service:copy-progress');
    s.minimize({ board_key: 'a/b' });
    var closed = 0;
    stub(modal, 'close', function() { closed++; });
    var details = this.owner.factoryFor('component:copy-progress-details').create();
    details.onClose();
    assert.strictEqual(closed, 1);
    assert.strictEqual(s.get('status'), 'copying', 'still in the drawer');
    details.destroy();
  });
});

module('Unit | Component | copying-board passes on what the copy is doing', function(hooks) {
  setupTest(hooks);
  hooks.afterEach(function() { restoreStubs(); });

  test('the copying window shows the status line, and a minimized copy hands it to the drawer', function(assert) {
    var on_progress = null;
    stub(editManager, 'copy_board', function(b, decision, u, mp, lib, owner_, disconnect, opts) { on_progress = opts && opts.on_progress; return new RSVP.Promise(function() { }); });
    stub(modal, 'close', function() { });
    var board = EmberObject.create({ id: '1_5', key: 'example/source', locale: 'en', set: function() { } });
    var comp = this.owner.factoryFor('component:copying-board').create({
      modal: { getSettingsFor: function() { return null; } },
      model: { action: 'keep_links', board: board, user: EmberObject.create({ id: 'self' }), symbol_library: 'original' }
    });
    assert.strictEqual(typeof on_progress, 'function', 'the copy reports progress to the window');
    on_progress(20, { sub_status: 'copying_boards' });
    assert.strictEqual(comp.get('copy_status_text'), 'Copying the boards...', 'the window says what it is doing');
    comp.minimize();
    on_progress(60, { sub_status: 'relinking_boards' });
    var s = this.owner.lookup('service:copy-progress');
    assert.strictEqual(s.get('percent'), 60);
    assert.deepEqual(s.get('detail'), { sub_status: 'relinking_boards' }, 'the drawer gets the detail');
    comp.destroy();
    s.dismiss();
  });
});

/* Codex review of #1489 (P1). minimize() closes the copying window, which DESTROYS the copying-board component
 * (modal-container.hbs renders it only while it is the current window), and the copy keeps reporting. The progress
 * callback returned early for a destroyed component, so after minimizing the drawer and the details window got no
 * percent and no status text until the copy ended. The tests above stub modal.close, so the component survived and
 * never showed it. */
module('Unit | Component | copying-board keeps reporting after it is closed', function(hooks) {
  setupTest(hooks);
  hooks.afterEach(function() { restoreStubs(); });

  test('a minimized copy reports its percent and detail to the drawer after the window is destroyed', async function(assert) {
    var on_progress = null;
    stub(editManager, 'copy_board', function(b, decision, u, mp, lib, owner_, disconnect, opts) { on_progress = opts && opts.on_progress; return new RSVP.Promise(function() { }); });
    stub(modal, 'close', function() { });
    var board = EmberObject.create({ id: '1_5', key: 'example/source', locale: 'en', set: function() { } });
    var comp = this.owner.factoryFor('component:copying-board').create({
      modal: { getSettingsFor: function() { return null; } },
      model: { action: 'keep_links', board: board, user: EmberObject.create({ id: 'self' }), symbol_library: 'original' }
    });
    comp.minimize();
    comp.destroy();
    var s = this.owner.lookup('service:copy-progress');
    await new RSVP.Promise(function(resolve) { setTimeout(resolve, 0); });
    assert.true(comp.get('isDestroyed'), 'the window is gone, as it is once minimize() closes it');
    on_progress(70, { sub_status: 'relinking_boards' });
    assert.strictEqual(s.get('percent'), 70, 'the drawer still gets the percent');
    assert.deepEqual(s.get('detail'), { sub_status: 'relinking_boards' }, 'and what the copy is doing');
    s.dismiss();
  });
});
