import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, click, triggerKeyEvent } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import * as QUnit from 'qunit';

/* GUARDS FOR #1684: MOVING THE LISTBOX ROLE MUST NOT MOVE ANYTHING ON SCREEN OR CHANGE THE KEYS (2026-12-29). The
 * listbox role moves from the popup (`.bound-select__list`, `.modern-select__list`) to an inner list, and the search
 * box and pager move out of it. These tests pin develop's geometry and keyboard behavior, so they pass before and
 * after the change and fail if the inner list picks up the browser's and Bootstrap's list styles (40px indent,
 * bullets, a 10px bottom margin) or a grid loses its 6px gaps. Distances are measured from the rendered page
 * (frontend.css is loaded); `#ember-testing` is scaled, so each is divided by the scale. */
QUnit.module('Integration | Component | picker listbox layout and keys', function(hooks) {
  setupRenderingTest(hooks);

  function scale() {
    var el = document.querySelector('#ember-testing');
    return el ? el.getBoundingClientRect().width / el.offsetWidth : 1;
  }
  function px(n) { return Math.round(n / scale()); }
  function box(sel) { var el = document.querySelector(sel); return el ? el.getBoundingClientRect() : null; }
  function options(sel) { return Array.from(document.querySelectorAll(sel)); }

  var CONTENT = [{ id: 'en', name: 'English' }, { id: 'es', name: 'Spanish' }, { id: 'fr', name: 'French' }];

  QUnit.test('BoundSelect plain: options start at the popup padding, with no list marker', async function(assert) {
    this.set('content', CONTENT);
    await render(hbs`<BoundSelect @select_id="ll_plain" @content={{this.content}} @selection="en" />`);
    await click('.bound-select__trigger');
    var pop = box('.bound-select__list'), opt = options('.bound-select__option')[0];
    var o = opt.getBoundingClientRect();
    assert.deepEqual({ left: px(o.left - pop.left), top: px(o.top - pop.top), marker: window.getComputedStyle(opt.parentElement).listStyleType },
      { left: 7, top: 7, marker: 'none' });
  });

  QUnit.test('BoundSelect searchable: options sit the same distance below the search box', async function(assert) {
    this.set('content', CONTENT);
    await render(hbs`<BoundSelect @select_id="ll_search" @content={{this.content}} @selection="en" @searchable={{true}} @search_placeholder="Search" />`);
    await click('.bound-select__trigger');
    var pop = box('.bound-select__list'), input = box('.bound-select__search-input'), o = options('.bound-select__option')[0].getBoundingClientRect();
    assert.deepEqual({ left: px(o.left - pop.left), below_search: px(o.top - input.bottom) }, { left: 7, below_search: 13 });
  });

  QUnit.test('BoundSelect paged grid: cells keep their 6px gaps and their distance from the page buttons', async function(assert) {
    var years = [];
    for (var y = 2026; y > 1990; y--) { years.push({ id: String(y), name: String(y) }); }
    this.set('content', years);
    await render(hbs`<BoundSelect @select_id="ll_year" @content={{this.content}} @selection="2026" @grid={{true}} @paged={{true}} />`);
    await click('.bound-select__trigger');
    var cells = options('.bound-select__option').map(function(c) { return c.getBoundingClientRect(); });
    var prev = box('.bound-select__pager--prev .bound-select__pager-btn'), next = box('.bound-select__pager--next .bound-select__pager-btn');
    var last = cells[cells.length - 1];
    assert.deepEqual({
      columns: new Set(cells.map(function(c) { return Math.round(c.left); })).size,
      col_gap: px(cells[1].left - cells[0].right),
      row_gap: px(cells[3].top - cells[0].bottom),
      below_prev: px(cells[0].top - prev.bottom),
      above_next: px(next.top - last.bottom),
    }, { columns: 3, col_gap: 6, row_gap: 6, below_prev: 8, above_next: 8 });
  });

  /* The sign-up year picker (`templates/register.hbs`): searchable, paged, a 4-column grid, with a blank placeholder row
   * that the grid drops. A fixed-width wrapper, because the popup is `max(100%, 320px)` of its container. */
  QUnit.test('BoundSelect sign-up year grid: 4 columns, 6px gaps, and the same distances from the search box and page buttons', async function(assert) {
    var years = [{ id: '', name: 'Year' }];
    for (var y = 2026; y > 1900; y--) { years.push({ id: String(y), name: String(y) }); }
    this.set('content', years);
    await render(hbs`<div style="width: 300px; position: relative;"><BoundSelect @select_id="ll_year4" @ariaLabel="Birth year" @content={{this.content}} @selection="" @searchable={{true}} @paged={{true}} @grid={{true}} @gridColumns={{4}} /></div>`);
    await click('.bound-select__trigger');
    var cells = options('.bound-select__option').map(function(c) { return c.getBoundingClientRect(); });
    var search = box('.bound-select__search'), prev = box('.bound-select__pager--prev .bound-select__pager-btn'), next = box('.bound-select__pager--next .bound-select__pager-btn');
    var last = cells[cells.length - 1];
    var got = {
      columns: new Set(cells.map(function(c) { return Math.round(c.left); })).size,
      col_gap: px(cells[1].left - cells[0].right),
      row_gap: px(cells[4].top - cells[0].bottom),
      prev_below_search: px(prev.top - search.bottom),
      below_prev: px(cells[0].top - prev.bottom),
      above_next: px(next.top - last.bottom),
      popup_width: px(box('.bound-select__list').width),
    };
    assert.deepEqual(got, { columns: 4, col_gap: 6, row_gap: 6, prev_below_search: 12, below_prev: 8, above_next: 8, popup_width: 320 }, JSON.stringify(got));
  });

  QUnit.test('ModernSelect searchable: options start at the popup padding, below the search row', async function(assert) {
    this.set('content', CONTENT);
    await render(hbs`<ModernSelect @selectId="ll_ms" @ariaLabel="Organization" @content={{this.content}} @selection="en" @searchable={{true}} @searchPlaceholder="Search" />`);
    await click('.modern-select__trigger');
    var pop = box('.modern-select__list'), row = box('.modern-select__search-row'), opt = options('.modern-select__option')[0];
    var o = opt.getBoundingClientRect();
    assert.deepEqual({ left: px(o.left - pop.left), below_row: px(o.top - row.bottom), marker: window.getComputedStyle(opt.parentElement).listStyleType },
      { left: 7, below_row: 6, marker: 'none' });
  });

  QUnit.test('BoundSelect keys: search box first, arrows through options, Escape back to the trigger', async function(assert) {
    this.set('content', CONTENT);
    await render(hbs`<BoundSelect @select_id="ll_keys" @content={{this.content}} @selection="" @searchable={{true}} @search_placeholder="Search" />`);
    await click('.bound-select__trigger');
    var seen = [document.activeElement.className];
    await triggerKeyEvent(document.activeElement, 'keydown', 'ArrowDown'); seen.push(document.activeElement.textContent.trim());
    await triggerKeyEvent(document.activeElement, 'keydown', 'ArrowDown'); seen.push(document.activeElement.textContent.trim());
    await triggerKeyEvent(document.activeElement, 'keydown', 'End'); seen.push(document.activeElement.textContent.trim());
    await triggerKeyEvent(document.activeElement, 'keydown', 'Home'); seen.push(document.activeElement.textContent.trim());
    await triggerKeyEvent(document.activeElement, 'keydown', 'Escape');
    seen.push(document.activeElement.className, !!document.querySelector('.bound-select__list'));
    assert.deepEqual(seen, ['bound-select__search-input', 'English', 'Spanish', 'French', 'English', 'bound-select__trigger', false]);
  });

  QUnit.test('ModernSelect keys: search box first, arrows through options, Escape back to the trigger', async function(assert) {
    this.set('content', CONTENT);
    await render(hbs`<ModernSelect @selectId="ll_mkeys" @ariaLabel="Organization" @content={{this.content}} @selection="" @searchable={{true}} @searchPlaceholder="Search" />`);
    await click('.modern-select__trigger');
    var seen = [document.activeElement.className];
    await triggerKeyEvent(document.activeElement, 'keydown', 'ArrowDown'); seen.push(document.activeElement.textContent.trim());
    await triggerKeyEvent(document.activeElement, 'keydown', 'ArrowDown'); seen.push(document.activeElement.textContent.trim());
    await triggerKeyEvent(document.activeElement, 'keydown', 'End'); seen.push(document.activeElement.textContent.trim());
    await triggerKeyEvent(document.activeElement, 'keydown', 'Home'); seen.push(document.activeElement.textContent.trim());
    await triggerKeyEvent(document.activeElement, 'keydown', 'Escape');
    seen.push(document.activeElement.className, !!document.querySelector('.modern-select__list'));
    assert.deepEqual(seen, ['modern-select__search-input', 'English', 'Spanish', 'French', 'English', 'modern-select__trigger', false]);
  });
});
