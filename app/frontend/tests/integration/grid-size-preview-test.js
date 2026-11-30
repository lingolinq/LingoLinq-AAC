import { module, test } from 'qunit';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';

/* #1399 section 4. The small picture on each Create choice (keep the grid, shrink it, grow it):
 * one cell per space, shaded where a word lands. It is decoration for the words beside it, so
 * screen readers skip it. */
module('Integration | Component | grid-size-preview', function(hooks) {
  setupRenderingTest(hooks);

  test('draws one cell per space and shades the ones holding a word', async function(assert) {
    this.cells = [['cup', 'hat', '', ''], ['go', '', '', '']];
    await render(hbs`<GridSizePreview @cells={{this.cells}} />`);
    assert.dom('.grid-size-preview').hasAttribute('aria-hidden', 'true');
    assert.dom('.grid-size-preview__row').exists({ count: 2 });
    assert.dom('.grid-size-preview__cell').exists({ count: 8 });
    assert.dom('.grid-size-preview__cell--filled').exists({ count: 3 });
  });

  test('draws nothing for a missing grid', async function(assert) {
    await render(hbs`<GridSizePreview />`);
    assert.dom('.grid-size-preview__cell').doesNotExist();
  });
});
