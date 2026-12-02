import { module, test } from 'qunit';
import { setupTest } from 'ember-qunit';
import { setupBootTimersEarly } from 'frontend/tests/helpers/boot-timers';

/* The Save Board completeness dialogs.
 *
 * These cover the text the dialogs assemble in JS rather than in the template: the grid
 * labels for the size the person has and the size they are offered (#1399 section 4). They are
 * built in code because they interpolate numbers into translated strings, so
 * a regression in either shows up as a sentence that reads wrongly rather than as an
 * exception -- exactly the kind of thing no other check would catch.
 *
 * The model is set AFTER construction on purpose. `init` resolves its options from the modal
 * service and only falls back to an already-set `model`, so a model handed to `create()` is
 * replaced by the service's (empty) settings before any test could read it.
 */
module('Integration | Component | confirm board dialogs', function(hooks) {
  setupTest(hooks);
  setupBootTimersEarly(hooks);

  function build(owner, name, model) {
    var c = owner.factoryFor('component:' + name).create();
    c.set('model', model);
    return c;
  }

  test('the blank-board dialog names the grid it is about to save', function(assert) {
    var c = build(this.owner, 'confirm-blank-board', { rows: 6, columns: 7 });
    assert.strictEqual(c.get('grid_label'), '6 × 7');
  });

  test('a missing grid size degrades to zeroes rather than "undefined × undefined"', function(assert) {
    var c = build(this.owner, 'confirm-blank-board', {});
    assert.strictEqual(c.get('grid_label'), '0 × 0');
  });

  test('the partial dialog reports the chosen size and the fitted one separately', function(assert) {
    var c = build(this.owner, 'confirm-partial-board', {
      rows: 5, columns: 6, filled: 4, total: 30,
      can_fit: true, fit_rows: 2, fit_columns: 2
    });
    assert.strictEqual(c.get('grid_label'), '5 × 6', 'the size the person has');
    assert.strictEqual(c.get('fit_label'), '2 × 2', 'the near-square size that holds their words');
  });

  test('the grow dialog reports the current size and the one that holds every word', function(assert) {
    var c = build(this.owner, 'confirm-grow-board', { rows: 2, columns: 2, total: 4, words: 10, grow_rows: 3, grow_columns: 4 });
    assert.strictEqual(c.get('grid_label'), '2 × 2');
    assert.strictEqual(c.get('grow_label'), '3 × 4');
  });
});
