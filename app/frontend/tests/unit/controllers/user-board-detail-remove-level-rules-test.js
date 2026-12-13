import { module, test } from 'qunit';
import { setupTest } from '../../helpers';
import Button from 'frontend/utils/button';
import editManager from 'frontend/utils/edit_manager';
import modal from 'frontend/utils/modal';

/* "Remove level rules" (set_level_paint_action('clear')) also removes a level chosen in Button Settings and not yet
 * saved: Save would otherwise build it from the dialog's level form (utils/level_form.js,
 * docs/task-management/2026-12-11_level-form-after-button-settings.md). */
module('Unit | Controller | user/board-detail Remove level rules', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    this.originals = { clear_preview_levels: editManager.clear_preview_levels, clear_paint_mode: editManager.clear_paint_mode, notice: modal.notice };
    editManager.clear_preview_levels = () => {};
    editManager.clear_paint_mode = () => {};
    modal.notice = () => {};
    this.controller = this.owner.factoryFor('controller:user/board-detail').create();
  });

  hooks.afterEach(function() {
    editManager.clear_preview_levels = this.originals.clear_preview_levels;
    editManager.clear_paint_mode = this.originals.clear_paint_mode;
    modal.notice = this.originals.notice;
    if(this.controller) { this.controller.destroy(); this.controller = null; }
  });

  test('removes saved levels and a level chosen in Button Settings', function(assert) {
    const saved = Button.create({ id: 1, label: 'apple', level_modifications: { pre: { hidden: true }, 3: { hidden: false } } });
    const chosen = Button.create({ id: 2, label: 'ball', level_style: 'basic', hidden_level: 3, level_form_basis: 'null' });
    this.controller.set('ordered_buttons', [[saved, chosen]]);
    this.controller.send('set_level_paint_action', 'clear');
    assert.strictEqual(saved.get('level_modifications'), null);
    assert.deepEqual(['level_style', 'hidden_level', 'level_form_basis'].map((key) => chosen.get(key)), [undefined, undefined, undefined]);
  });
});
