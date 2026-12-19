import { module, test } from 'qunit';
import { setupTest } from '../../helpers';
import Button from 'frontend/utils/button';
import editManager from 'frontend/utils/edit_manager';
import contentGrabbers from 'frontend/utils/content_grabbers';
import Utils from 'frontend/utils/misc';
import EmberObject from '@ember/object';
import { settled } from '@ember/test-helpers';

/* Button Settings records which levels its level form was made from when it closes, and drops a form that no longer
 * matches when it opens again (utils/level_form.js), so Save does not put back levels changed after the dialog
 * closed (docs/task-management/2026-12-11_level-form-after-button-settings.md). */
module('Unit | Component | button-settings level form', function(hooks) {
  setupTest(hooks);

  const LEVEL = { pre: { hidden: true }, 1: { hidden: false } };

  hooks.beforeEach(function() {
    this.originals = { controller: editManager.controller, dialog_edit: editManager.dialog_edit, history: editManager.get('history'),
      future: editManager.get('future'), Button: editManager.Button, all_pages: Utils.all_pages,
      setup: contentGrabbers.setup, check_for_dropped_file: contentGrabbers.check_for_dropped_file };
    Utils.all_pages = () => ({ then: function() { return this; } });
    contentGrabbers.setup = () => {};
    contentGrabbers.check_for_dropped_file = () => {};
    this.tile = Button.create({ id: 4, label: 'dog' });
    this.tile.load_image = () => {};
    this.tile.load_sound = () => {};
    editManager.Button = Button;
    const board = EmberObject.create({ id: '1_1', locale: 'en', buttons: [{ id: 4, label: 'dog' }], translations_for_button: () => ({}) });
    editManager.controller = EmberObject.create({ ordered_buttons: [[this.tile]], model: board });
    editManager.setProperties({ history: [], future: [] });
    this.component = this.owner.factoryFor('component:button-settings').create();
    this.component._runClosing = () => {};
    this.component._symbol_for_new_label = () => {};
    this.component.set('model', { button: this.tile, board: board });
    // Opening, up to just after the level form is made (the next thing it does is set the dialog's tab).
    this.open = () => {
      const set = this.component.set;
      this.component.set = function(key) {
        if(key === 'state') { throw new Error('past the level form'); }
        return set.apply(this, arguments);
      };
      try { this.component.didInsertElement(); } catch(e) { if(!/past the level form/.test(e.message)) { throw e; } }
      this.component.set = set;
    };
  });

  hooks.afterEach(function() {
    if(this.component) { this.component.destroy(); this.component = null; }
    editManager.setProperties({ history: this.originals.history, future: this.originals.future });
    editManager.controller = this.originals.controller;
    editManager.dialog_edit = this.originals.dialog_edit;
    editManager.Button = this.originals.Button;
    Utils.all_pages = this.originals.all_pages;
    contentGrabbers.setup = this.originals.setup;
    contentGrabbers.check_for_dropped_file = this.originals.check_for_dropped_file;
  });

  test('closing records the levels the form was made from', async function(assert) {
    this.open();
    assert.strictEqual(this.tile.get('level_style'), 'none', 'a button with no levels gets the "no levels" form');
    this.component.willDestroyElement();
    await Promise.resolve();
    assert.strictEqual(this.tile.get('level_form_basis'), 'null');
  });

  test('opening again makes the form again from levels painted since', function(assert) {
    this.tile.setProperties({ level_style: 'none', level_form_basis: 'null', level_modifications: JSON.parse(JSON.stringify(LEVEL)) });
    this.open();
    assert.strictEqual(this.tile.get('level_style'), 'basic');
    assert.strictEqual(this.tile.get('hidden_level'), 1);
    assert.strictEqual(this.tile.get('level_form_basis'), undefined);
  });

  test('opening again keeps a level chosen in an earlier visit', function(assert) {
    this.tile.setProperties({ level_style: 'basic', hidden_level: 3, level_form_basis: 'null' });
    this.open();
    assert.strictEqual(this.tile.get('level_style'), 'basic');
    assert.strictEqual(this.tile.get('hidden_level'), 3);
  });
  test('a rule hiding and turning the link off at the same level opens with that level in both dropdowns', function(assert) {
    this.tile.set('level_modifications', { pre: { hidden: true, link_disabled: true }, 3: { hidden: false, link_disabled: false } });
    this.open();
    assert.strictEqual(this.tile.get('level_style'), 'basic');
    assert.strictEqual(this.tile.get('hidden_level'), 3);
    assert.strictEqual(this.tile.get('link_disabled_level'), 3);
  });

  // How a person reaches "No Level Overrides" with an override (utils/edit_manager.js apply_level_form keeps it).
  test('one tick of Hide on a button with a hide level rule saves an override', async function(assert) {
    this.tile.setProperties({ hidden: false, level_modifications: { pre: { hidden: true }, 3: { hidden: false } } });
    this.open();
    await settled();
    this.tile.set('hidden', true);
    await settled();
    assert.deepEqual(this.tile.get('level_modifications.override'), { hidden: true });
  });

  test('a rule the Basic form cannot show opens in the Advanced form', function(assert) {
    const rule = { pre: { hidden: true }, 3: { hidden: false, label: 'APPLE' } };
    this.tile.set('level_modifications', rule);
    this.open();
    assert.strictEqual(this.tile.get('level_style'), 'advanced');
    assert.deepEqual(JSON.parse(this.tile.get('level_json')), rule);
  });
});
