import { module, test } from 'qunit';
import Button from 'frontend/utils/button';
import { record_level_form_basis, level_form_is_current, drop_stale_level_form, set_basic_level, level_form_for } from 'frontend/utils/level_form';

/* Button Settings leaves a level form on its button (components/button-settings.js didInsertElement), and Save
 * builds the button's levels from it (utils/edit_manager.js process_for_saving). The form counts only while the
 * levels are still the ones it was made from. */
module('Unit | Utility | level form', function() {
  const LEVEL = { pre: { hidden: true }, 1: { hidden: false } };
  const copy = (value) => JSON.parse(JSON.stringify(value));

  test('a closed dialog records the levels its form was made from', function(assert) {
    const button = Button.create({ id: 2, level_style: 'none' });
    record_level_form_basis(button);
    assert.strictEqual(button.get('level_form_basis'), 'null');
    button.set('level_modifications', {});
    assert.true(level_form_is_current(button), 'no levels is no levels, however it is written');
  });

  test('the form stops counting once something else changes the levels', function(assert) {
    const button = Button.create({ id: 2, level_style: 'basic', hidden_level: 1, level_modifications: copy(LEVEL) });
    record_level_form_basis(button);
    assert.true(level_form_is_current(button));
    button.set('level_modifications', null);
    assert.false(level_form_is_current(button));
  });

  test('a form that never recorded its levels keeps counting', function(assert) {
    const button = Button.create({ id: 2, level_style: 'basic', hidden_level: 3 });
    assert.true(level_form_is_current(button));
  });

  test('nothing is recorded on a button without a form', function(assert) {
    const button = Button.create({ id: 2 });
    record_level_form_basis(button);
    assert.strictEqual(button.get('level_form_basis'), undefined);
    record_level_form_basis({ button: button });
    record_level_form_basis(null);
    assert.ok(true, 'what the dialog holds when it closed before opening is ignored');
  });

  test('opening the dialog again drops a form that no longer matches, so it is made again', function(assert) {
    const button = Button.create({ id: 2, level_style: 'none', level_json: '{}' });
    record_level_form_basis(button);
    button.set('level_modifications', copy(LEVEL));
    drop_stale_level_form(button);
    assert.deepEqual(
      ['level_style', 'hidden_level', 'link_disabled_level', 'level_json', 'level_form_basis'].map((key) => button.get(key)),
      [undefined, undefined, undefined, undefined, undefined]);
    assert.deepEqual(button.get('level_modifications'), LEVEL);
  });

  test('opening the dialog again keeps a form that still matches', function(assert) {
    const button = Button.create({ id: 2, level_style: 'basic', hidden_level: 3 });
    record_level_form_basis(button);
    drop_stale_level_form(button);
    assert.strictEqual(button.get('level_style'), 'basic');
    assert.strictEqual(button.get('hidden_level'), 3);
  });

  test('the Basic form moves a rule to its new level and leaves the other rule alone', function(assert) {
    const mods = { pre: { hidden: true, link_disabled: true }, 3: { hidden: false, link_disabled: false } };
    set_basic_level(mods, 'hidden', 5);
    assert.deepEqual(mods, { pre: { hidden: true, link_disabled: true }, 3: { link_disabled: false }, 5: { hidden: false } });
  });

  test('the Basic form drops a level left with no rules, and keeps an override', function(assert) {
    const mods = { pre: { hidden: true }, 2: { hidden: false }, override: { hidden: true } };
    set_basic_level(mods, 'hidden', '7');
    assert.deepEqual(mods, { pre: { hidden: true }, 7: { hidden: false }, override: { hidden: true } });
  });
  // What Button Settings' level form shows for a rule (components/button-settings.js, on open). Save asks the same
  // question, so clearing a level removes only a rule the form showed (utils/edit_manager.js apply_level_form).
  test('a rule hiding and turning the link off at the same level shows that level in both dropdowns', function(assert) {
    assert.deepEqual(level_form_for({ pre: { hidden: true, link_disabled: true }, 3: { hidden: false, link_disabled: false } }),
      { style: 'basic', hidden_level: 3, link_disabled_level: 3 });
  });

  test('hide and link rules at different levels show each level, and an override is not shown', function(assert) {
    assert.deepEqual(level_form_for({ pre: { hidden: true, link_disabled: true }, 3: { hidden: false }, 6: { link_disabled: false }, override: { hidden: true } }),
      { style: 'basic', hidden_level: 3, link_disabled_level: 6 });
  });

  test('a rule the Basic form cannot show is Advanced', function(assert) {
    assert.strictEqual(level_form_for({ pre: { hidden: true }, 3: { hidden: false, label: 'APPLE' } }).style, 'advanced', 'another setting at a level');
    assert.strictEqual(level_form_for({ pre: { hidden: true }, 3: { hidden: false }, 5: { hidden: false } }).style, 'advanced', 'one rule at two levels');
    assert.strictEqual(level_form_for({ pre: { hidden: true, link_disabled: true }, 3: { hidden: false, link_disabled: false }, 5: { link_disabled: false } }).style, 'advanced', 'the link rule again at a second level');
    assert.strictEqual(level_form_for({ pre: { hidden: false }, 3: { hidden: true } }).style, 'advanced', 'hidden from a level on');
    assert.strictEqual(level_form_for({ pre: { label: 'x' } }).style, 'advanced', 'another setting before every level');
  });

  test('no rule shows no levels', function(assert) {
    assert.deepEqual(level_form_for(null), { style: 'none' });
    assert.deepEqual(level_form_for({}), { style: 'none' });
  });
});
