import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, click } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import * as QUnit from 'qunit';

/* PICKER SECTION LABELS ARE READABLE (2026-12-29). A labeled divider in a BoundSelect list ("System Fonts" in the
 * Preferences font picker) was 12px `rgba($la-navy, 0.5)` on white: 2.84:1 on dev, below WCAG AA's 4.5:1 for text of
 * that size. Rendering tests load frontend.css, so the computed styles are the real cascade. The contrast is worked
 * out from the computed colors, with every background from the label up to the page laid over white, which is exact
 * here because the list is a flat color (no gradient or image under the label). */
QUnit.module('Integration | Component | bound-select section label', function(hooks) {
  setupRenderingTest(hooks);

  function rgba(text) {
    var m = String(text).match(/rgba?\(([^)]+)\)/);
    if (!m) { return null; }
    var p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  }
  function over(top, bottom) {
    return { r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 };
  }
  function luminance(c) {
    var f = function(v) { v = v / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  }
  function contrast(el) {
    var chain = [];
    for (var n = el; n; n = n.parentElement) { chain.unshift(n); }
    var bg = { r: 255, g: 255, b: 255, a: 1 };
    chain.forEach(function(x) { var c = rgba(window.getComputedStyle(x).backgroundColor); if (c && c.a > 0) { bg = over(c, bg); } });
    var fg = over(rgba(window.getComputedStyle(el).color), bg);
    var a = luminance(fg), b = luminance(bg);
    return Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100;
  }

  QUnit.test('a section label has at least 4.5:1 contrast and the 14px AAC size', async function(assert) {
    this.set('content', [
      { id: 'arial', name: 'Arial' },
      { divider: true, label: 'System Fonts' },
      { id: 'brush_script', name: 'Brush Script MT' },
    ]);
    await render(hbs`<BoundSelect @select_id="divider_label" @content={{this.content}} @selection="arial" />`);
    await click('.bound-select__trigger');
    var label = document.querySelector('.bound-select__divider');
    var ratio = label ? contrast(label) : 0;
    var px = label ? parseFloat(window.getComputedStyle(label).fontSize) : 0;
    assert.true(ratio >= 4.5, `contrast ${ratio}:1`);
    assert.true(px >= 14, `size ${px}px`);
  });
});
