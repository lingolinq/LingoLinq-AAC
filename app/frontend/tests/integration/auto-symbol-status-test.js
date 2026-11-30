import { module, test } from 'qunit';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, click, settled } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import EmberObject, { set } from '@ember/object';
import editManager from 'frontend/utils/edit_manager';

/* #1399 section 2B. A failed automatic symbol lookup was silent: the tile got no picture and no
 * message. AutoSymbolStatus shows a short message on the tile from the button's auto_symbol_status
 * (utils/edit_manager.js lucky_symbols): 'failed' with a Try again button that looks the word up
 * again, 'none' (the word has no symbol) worded separately with no retry. The retry must not reach
 * the tile, where a click opens Button Settings in edit mode. */
module('Integration | Component | auto-symbol-status', function(hooks) {
  setupRenderingTest(hooks);

  hooks.beforeEach(function() {
    this.looked_up = [];
    this.original_lucky = editManager.lucky_symbol;
    editManager.lucky_symbol = (id) => { this.looked_up.push(id); };
    this.tile_clicks = 0;
    this.set('tileClick', () => { this.tile_clicks++; });
  });

  hooks.afterEach(function() {
    editManager.lucky_symbol = this.original_lucky;
  });

  test('a failed lookup says so and offers Try again, which looks the word up again', async function(assert) {
    this.set('button', EmberObject.create({ id: '1_7', label: "lamp", auto_symbol_status: 'failed' }));
    await render(hbs`<div {{on "click" this.tileClick}}><AutoSymbolStatus @button={{this.button}} /></div>`);
    assert.dom('.auto-symbol-status').exists();
    assert.dom('.auto-symbol-status').includesText("Picture search failed");
    assert.dom('.auto-symbol-status button').hasText("Try Again");
    await click('.auto-symbol-status button');
    assert.deepEqual(this.looked_up, ['1_7']);
    assert.strictEqual(this.tile_clicks, 0, 'the click does not reach the tile');
  });

  test('a word with no symbol is worded separately and has no retry', async function(assert) {
    this.set('button', EmberObject.create({ id: '1_7', label: "zzqx", auto_symbol_status: 'none' }));
    await render(hbs`<AutoSymbolStatus @button={{this.button}} />`);
    assert.dom('.auto-symbol-status').includesText("No picture found");
    assert.dom('.auto-symbol-status').doesNotIncludeText("failed");
    assert.dom('.auto-symbol-status button').doesNotExist();
  });

  test('nothing shows without a status, and the message follows the status', async function(assert) {
    this.set('button', EmberObject.create({ id: '1_7', label: "lamp", auto_symbol_status: null }));
    await render(hbs`<AutoSymbolStatus @button={{this.button}} />`);
    assert.dom('.auto-symbol-status').doesNotExist();
    set(this.button, 'auto_symbol_status', 'failed');
    await settled();
    assert.dom('.auto-symbol-status').exists();
    set(this.button, 'auto_symbol_status', null);
    await settled();
    assert.dom('.auto-symbol-status').doesNotExist();
  });
});
