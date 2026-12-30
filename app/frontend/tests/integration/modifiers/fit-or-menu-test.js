import { module, test } from 'qunit';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, waitUntil } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import { htmlSafe } from '@ember/template';

/* {{fit-or-menu}} moves the signed-out header's centred links between the logo and the buttons when
 * they would touch either, and marks the bar `is-nav-squeezed` (menu button shows) when they are wider
 * than that space (2026-12-29). The bar here is laid out like the header: logo at the left, buttons at
 * the right, links centred over the bar. */
module('Integration | Modifier | fit-or-menu', function(hooks) {
  setupRenderingTest(hooks);

  /* The test page draws #ember-testing at half size, so measured px would not be CSS px. */
  hooks.beforeEach(function() {
    this.page = document.getElementById('ember-testing');
    this.pageTransform = this.page.style.transform;
    this.page.style.transform = 'none';
    // `left` comes from a stylesheet, as in the app: the modifier owns the inline one.
    this.sheet = document.createElement('style');
    this.sheet.textContent = '#bar .la-topbar-nav { left: 50%; margin: 0; }';
    document.head.appendChild(this.sheet);
    this.size = function(bar, links, logo, buttons) {
      this.setProperties({
        bar: htmlSafe('position: relative; display: flex; width: ' + bar + 'px; height: 60px'),
        links: htmlSafe('position: absolute; transform: translateX(-50%); white-space: nowrap; width: ' + links + 'px; height: 20px'),
        logo: htmlSafe('display: block; width: ' + logo + 'px; height: 20px'),
        buttons: htmlSafe('margin-left: auto; width: ' + buttons + 'px; height: 20px')
      });
    };
    this.draw = async function() {
      await render(hbs`<div id="bar" style={{this.bar}}><span class="app-navbar__nav-header"><img alt="" style={{this.logo}}></span><div class="la-topbar-nav" style={{this.links}} {{fit-or-menu}}></div><div class="la-topbar-right" style={{this.buttons}}></div></div>`);
      return this.element.querySelector('#bar');
    };
  });

  hooks.afterEach(function() {
    this.page.style.transform = this.pageTransform;
    this.sheet.remove();
  });

  test('marked when the links are wider than the space, cleared when there is room', async function(assert) {
    this.size(1000, 800, 50, 200);
    var bar = await this.draw();
    assert.true(bar.classList.contains('is-nav-squeezed'), '750px of space for 800px of links');
    this.size(1300, 800, 50, 200);
    await waitUntil(function() { return !bar.classList.contains('is-nav-squeezed'); }, { timeout: 2000 });
    assert.false(bar.classList.contains('is-nav-squeezed'), '1050px of space');
  });

  test('links that only reach the buttons move between the logo and the buttons', async function(assert) {
    this.size(1000, 700, 50, 200);
    var bar = await this.draw();
    var left = bar.getBoundingClientRect().left;
    var links = bar.querySelector('.la-topbar-nav').getBoundingClientRect();
    assert.false(bar.classList.contains('is-nav-squeezed'), '700px of links fit in 750px of space');
    assert.strictEqual(Math.round(links.left - left), 75, 'centred between 50 and 800, not over the bar (150)');
  });

  test('links that only reach the logo move between the logo and the buttons', async function(assert) {
    this.size(1000, 700, 200, 50);
    var bar = await this.draw();
    var links = bar.querySelector('.la-topbar-nav').getBoundingClientRect();
    assert.false(bar.classList.contains('is-nav-squeezed'), '700px of links fit in 750px of space');
    assert.strictEqual(Math.round(links.left - bar.getBoundingClientRect().left), 225, 'centred between 200 and 950');
  });

  test('links that fit stay centred over the bar', async function(assert) {
    this.size(1000, 300, 200, 200);
    var bar = await this.draw();
    var links = bar.querySelector('.la-topbar-nav');
    assert.false(bar.classList.contains('is-nav-squeezed'), 'no menu button');
    assert.strictEqual(links.style.left, '', 'not moved');
  });

  test('marked when the labels get longer', async function(assert) {
    this.size(1000, 300, 200, 200);
    var bar = await this.draw();
    assert.false(bar.classList.contains('is-nav-squeezed'), 'short links fit');
    this.size(1000, 640, 200, 200);
    await waitUntil(function() { return bar.classList.contains('is-nav-squeezed'); }, { timeout: 2000 });
    assert.true(bar.classList.contains('is-nav-squeezed'), '600px of space for 640px of links');
  });
});
