import { module, test } from 'qunit';
import { setupTest } from '../../helpers';

/* Search Boards: picking a board in the list fills the preview pane, which holds Open Board.
 * Side by side (wider than 900px) the preview sits beside the list, so the page scrolls to the
 * top. Stacked (900px and narrower, _search.scss) the preview is below the whole list, so it is
 * scrolled into view instead; otherwise a pick looks like it did nothing.
 */
module('Unit | Controller | search preview scrolls into view when stacked', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    this.matchMedia = window.matchMedia;
    this.preview = document.createElement('div');
    this.preview.className = 'ub-find-board__preview';
    this.scrolled = [];
    this.preview.scrollIntoView = (opts) => { this.scrolled.push(opts); };
    document.body.appendChild(this.preview);
  });
  hooks.afterEach(function() {
    window.matchMedia = this.matchMedia;
    this.preview.remove();
  });

  function stacked(is_stacked) {
    window.matchMedia = (query) => ({ matches: is_stacked && query === '(max-width: 900px)', media: query });
  }

  test('stacked: the preview is scrolled into view', function(assert) {
    stacked(true);
    this.owner.lookup('controller:search').send('select_preview_board', { name: 'Test Board' });
    assert.strictEqual(this.scrolled.length, 1);
  });

  test('side by side: the preview is not scrolled into view', function(assert) {
    stacked(false);
    this.owner.lookup('controller:search').send('select_preview_board', { name: 'Test Board' });
    assert.strictEqual(this.scrolled.length, 0);
  });
});
