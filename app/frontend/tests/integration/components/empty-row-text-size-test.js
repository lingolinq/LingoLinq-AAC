import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, click } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import * as QUnit from 'qunit';

/* EMPTY-ROW TEXT IS AT LEAST THE AAC FLOOR (2026-12-29). The shared empty-state rule in app/styles/app.scss
 * (`.bound-select__empty`, `.modern-select__empty`, `.dropdown-empty`) set 13px, below `$aac-font-size-xs` (14px),
 * while the rows next to it are 14px. Rendering tests load frontend.css, so the computed size is the real cascade.
 * `>= 14` pins the floor, not the token. */
QUnit.module('Integration | Component | empty-row text size', function(hooks) {
  setupRenderingTest(hooks);

  function size(selector) {
    var el = document.querySelector(selector);
    return el ? parseFloat(window.getComputedStyle(el).fontSize) : null;
  }

  QUnit.test('BoundSelect: the empty row is at least 14px', async function(assert) {
    this.set('content', []);
    await render(hbs`<BoundSelect @select_id="empty_bound" @content={{this.content}} @selection="" />`);
    await click('.bound-select__trigger');
    var px = size('.bound-select__empty');
    assert.true((px || 0) >= 14, `got ${px}px`);
  });

  QUnit.test('ModernSelect: the empty row is at least 14px', async function(assert) {
    this.set('content', []);
    await render(hbs`<ModernSelect @selectId="empty_modern" @content={{this.content}} @selection="" />`);
    await click('.modern-select__trigger');
    var px = size('.modern-select__empty');
    assert.true((px || 0) >= 14, `got ${px}px`);
  });
});
