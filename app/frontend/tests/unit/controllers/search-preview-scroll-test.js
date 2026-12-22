import { module, test } from 'qunit';
import { setupTest } from '../../helpers';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';

/* Search Boards: picking a board in the list fills the preview pane, which holds Open Board.
 * Side by side (wider than 900px) the preview sits beside the list, so the page scrolls to the
 * top. Stacked (900px and narrower, _search.scss) the preview is below the whole list, so it is
 * scrolled into view instead, clear of the fixed navbar; otherwise a pick looks like it did nothing.
 */
module('Unit | Controller | search preview scrolls into view when stacked', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    this.preview = document.createElement('div');
    this.preview.className = 'ub-find-board__preview';
    this.scrolled = [];
    this.preview.scrollIntoView = (opts) => { this.scrolled.push(opts); };
    document.body.appendChild(this.preview);
    this.window_scrolls = [];
    stub(window, 'scrollTo', (opts) => { this.window_scrolls.push(opts); });
  });
  hooks.afterEach(function() {
    restoreStubs();
    this.preview.remove();
  });

  function stacked(is_stacked) {
    stub(window, 'matchMedia', (query) => ({ matches: is_stacked && query === '(max-width: 900px)', media: query }));
  }

  test('stacked: the preview is scrolled into view below the navbar, not the page to the top', function(assert) {
    stacked(true);
    this.owner.lookup('controller:search').send('select_preview_board', { name: 'Test Board' });
    assert.strictEqual(this.scrolled.length, 1);
    assert.strictEqual(this.scrolled[0].block, 'start');
    assert.strictEqual(this.preview.style.scrollMarginTop, '12px', 'header bottom (none here) plus 12px');
    assert.strictEqual(this.window_scrolls.length, 0);
  });

  test('side by side: the page goes back to the top, and the preview is not scrolled into view', function(assert) {
    stacked(false);
    this.owner.lookup('controller:search').send('select_preview_board', { name: 'Test Board' });
    assert.strictEqual(this.scrolled.length, 0);
    assert.strictEqual(this.window_scrolls.length, 1);
    assert.strictEqual(this.window_scrolls[0].top, 0);
  });

  // Basic's left panel stacks the two at wider widths, so it is where they are that decides.
  test('wider than 900px but below the list: the preview is scrolled into view', function(assert) {
    stacked(false);
    assert.expect(2);
    const list = document.createElement('div');
    list.className = 'ub-find-board__panel';
    list.style.height = '200px';
    document.body.insertBefore(list, this.preview);
    try {
      this.owner.lookup('controller:search').send('select_preview_board', { name: 'Test Board' });
      assert.strictEqual(this.scrolled.length, 1);
      assert.strictEqual(this.window_scrolls.length, 0);
    } finally {
      list.remove();
    }
  });

  test('beside the list: the page goes back to the top', function(assert) {
    assert.expect(2);
    stacked(false);
    const list = document.createElement('div'), row = document.createElement('div');
    list.className = 'ub-find-board__panel';
    list.style.height = '200px';
    row.style.display = 'flex';
    document.body.appendChild(row);
    row.append(list, this.preview);
    try {
      this.owner.lookup('controller:search').send('select_preview_board', { name: 'Test Board' });
      assert.strictEqual(this.scrolled.length, 0);
      assert.strictEqual(this.window_scrolls.length, 1);
    } finally {
      row.remove();
    }
  });
});
