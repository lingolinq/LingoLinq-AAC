import { module, test } from 'qunit';
import { setupTest } from '../../helpers';
import EmberObject from '@ember/object';

/* The Modern page relabels its buttons from the board's stored words whenever ordered_buttons changes. While
 * editing, that put a translated board's stored words over labels not saved yet, on every Undo
 * (docs/task-management/2026-12-11_button-settings-undo.md). */
module('Unit | Controller | user/board-detail labels while editing', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    var relabel = this.owner.factoryFor('controller:user/board-detail').class.prototype._apply_shift_to_ordered_buttons;
    this.labelAfter = function(edit_mode) {
      var page = EmberObject.create({
        edit_mode: edit_mode,
        app_state: EmberObject.create({}),
        stashes: EmberObject.create({ working_vocalization: [] }),
        model: { contextualized_buttons: () => [{ id: 4, label: 'dog' }] },
        ordered_buttons: [[{ id: 4, label: 'wolf' }]],
      });
      relabel.call(page);
      return page.get('ordered_buttons')[0][0].label;
    };
  });

  test('keeps the label being edited', function(assert) {
    assert.strictEqual(this.labelAfter(true), 'wolf');
  });

  test('still relabels when not editing', function(assert) {
    assert.strictEqual(this.labelAfter(false), 'dog');
  });
});
