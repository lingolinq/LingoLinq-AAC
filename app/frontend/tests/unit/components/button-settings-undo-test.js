import { module, test } from 'qunit';
import { setupTest } from '../../helpers';
import Button from 'frontend/utils/button';
import editManager from 'frontend/utils/edit_manager';
import Utils from 'frontend/utils/misc';
import EmberObject from '@ember/object';

/* Button Settings starts an undo visit as it opens and ends it as it closes (utils/dialog_edit.js). A visit
 * that never ended would swallow every later undo step, and with them the unsaved-changes warning. */
module('Unit | Component | button-settings undo visit', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    this.originals = { controller: editManager.controller, dialog_edit: editManager.dialog_edit, history: editManager.get('history'),
      future: editManager.get('future'), Button: editManager.Button, all_pages: Utils.all_pages };
    Utils.all_pages = () => ({ then: function() { return this; } });
    this.tile = Button.create({ id: 4, label: 'dog' });
    // The first thing the dialog does to its button once the visit has begun; stopping there keeps this to the hook.
    this.tile.load_image = () => { throw new Error('opened'); };
    editManager.Button = Button;
    editManager.controller = EmberObject.create({ ordered_buttons: [[this.tile]], model: EmberObject.create({ id: '1_1', buttons: [{ id: 4, label: 'dog' }] }) });
    editManager.setProperties({ history: [], future: [] });
    this.component = this.owner.factoryFor('component:button-settings').create();
    this.component._runClosing = () => {};
    this.component.set('model', { button: this.tile, board: editManager.controller.get('model') });
  });

  hooks.afterEach(function() {
    if(this.component) { this.component.destroy(); this.component = null; }
    editManager.setProperties({ history: this.originals.history, future: this.originals.future });
    editManager.controller = this.originals.controller;
    editManager.dialog_edit = this.originals.dialog_edit;
    editManager.Button = this.originals.Button;
    Utils.all_pages = this.originals.all_pages;
  });

  test('opening starts the visit for its button, before the button is changed', function(assert) {
    assert.throws(() => this.component.didInsertElement(), /opened/);
    assert.ok(editManager.dialog_edit, 'the visit is open');
    assert.strictEqual(editManager.dialog_edit.id, 4);
  });

  test('closing ends it, so the next edit has its own undo step', async function(assert) {
    assert.throws(() => this.component.didInsertElement(), /opened/);
    editManager.save_state({ button_id: 4, changes: ['label'] });
    this.component.willDestroyElement();
    await Promise.resolve();
    assert.notOk(editManager.dialog_edit, 'the visit is over');
    editManager.save_state({ button_id: 4, changes: ['label'] });
    assert.strictEqual(editManager.get('history').length, 2);
  });

  test('closing ends it even when the closing work fails', async function(assert) {
    assert.throws(() => this.component.didInsertElement(), /opened/);
    this.component.set('model', this.tile);
    // didInsertElement stopped at load_image, before it recorded the label at open. Record it as opening would,
    // or closing takes the unchanged label for a new one and starts the automatic symbol a frame later, outliving
    // the test and reading an app-state service that is already torn down (_symbol_for_new_label).
    this.component.set('label_at_open', this.tile.get('label'));
    this.component._runClosing = () => { throw new Error('closing failed'); };
    assert.throws(() => this.component.willDestroyElement(), /closing failed/);
    await Promise.resolve();
    assert.notOk(editManager.dialog_edit);
  });
});
