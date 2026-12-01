import { setupRenderingTest } from 'frontend/tests/helpers';
import { render } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import * as QUnit from 'qunit';
import EmberObject from '@ember/object';

/* #1399 section 5. On the Modern page in edit mode, empty tiles could not be seen and had no label
 * field, so there was no way to see or type into the spaces for new buttons (Basic shows both).
 * The field was hidden on empty tiles on purpose (#625); the decision is now to match Basic. The
 * tile was invisible because the empty-tile wash was a faint navy, meant for a light panel, while
 * the edit-mode canvas is dark; edit mode now shares Speak mode's white wash. */
QUnit.module('Integration | board-detail-grid empty tiles in edit mode', function(hooks) {
  setupRenderingTest(hooks);

  hooks.beforeEach(function() {
    this.set('board', EmberObject.create({ id: '1_1', key: 'someone/board' }));
    this.set('ordered', [[{ id: 'b1', label: 'want' }, { id: 'b2', label: '', empty: true }]]);
  });

  var FIELD = '.md-board-detail-symbol-card__label-input';

  QUnit.test('every tile, empty ones too, has a label field in edit mode', async function(assert) {
    await render(hbs`<BoardDetailGrid @board={{this.board}} @orderedButtons={{this.ordered}} @editMode={{true}} @labelsEditable={{true}} />`);
    assert.dom(`[data-id="b1"] ${FIELD}`).exists('a tile with a word');
    assert.dom(`[data-id="b2"] ${FIELD}`).exists('an empty tile');
  });

  QUnit.test('outside edit mode no tile has a label field', async function(assert) {
    await render(hbs`<BoardDetailGrid @board={{this.board}} @orderedButtons={{this.ordered}} @editMode={{false}} @labelsEditable={{true}} />`);
    assert.dom(FIELD).doesNotExist();
  });

  QUnit.test('an empty tile in edit mode has the light wash that shows on the dark canvas', async function(assert) {
    await render(hbs`
      <div class="md-shell md-shell--board-detail md-shell--board-detail-edit">
        <BoardDetailGrid @board={{this.board}} @orderedButtons={{this.ordered}} @editMode={{true}} @labelsEditable={{true}} />
      </div>`);
    var bg = window.getComputedStyle(document.querySelector('.md-board-detail-symbol-card[data-id="b2"]')).backgroundColor;
    assert.strictEqual(bg, 'rgba(255, 255, 255, 0.5)', `got ${bg}`);
  });

  QUnit.test('dark mode keeps its own empty-tile wash in edit mode', async function(assert) {
    await render(hbs`
      <div class="md-shell md-shell--board-detail md-shell--board-detail-edit md-board-detail--dark">
        <BoardDetailGrid @board={{this.board}} @orderedButtons={{this.ordered}} @editMode={{true}} @labelsEditable={{true}} />
      </div>`);
    var bg = window.getComputedStyle(document.querySelector('.md-board-detail-symbol-card[data-id="b2"]')).backgroundColor;
    assert.strictEqual(bg, 'rgba(255, 255, 255, 0.08)', `got ${bg}`);
  });

  QUnit.test('a tile with only a picture keeps its label field', async function(assert) {
    this.set('ordered', [[{ id: 'p1', label: '', image_url: '/images/square.svg' }]]);
    await render(hbs`<BoardDetailGrid @board={{this.board}} @orderedButtons={{this.ordered}} @editMode={{true}} @labelsEditable={{true}} />`);
    assert.dom('[data-id="p1"] .md-board-detail-symbol-card__label-input').exists();
  });
});
