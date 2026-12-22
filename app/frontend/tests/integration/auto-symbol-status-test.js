import { module, test } from 'qunit';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, click, settled, triggerKeyEvent } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import EmberObject, { set } from '@ember/object';
import editManager from 'frontend/utils/edit_manager';
import buttonTracker from 'frontend/utils/raw_events';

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
    this.original_fetch = window.cg.ask_server_to_fetch;
    editManager.lucky_symbol = (id) => { this.looked_up.push(id); };
    this.tile_clicks = 0;
    this.set('tileClick', () => { this.tile_clicks++; });
  });

  hooks.afterEach(function() {
    editManager.lucky_symbol = this.original_lucky;
    window.cg.ask_server_to_fetch = this.original_fetch;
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

  // Basic and the older board page select a tile on mouseup/touchend in utils/raw_events.js, before
  // any click, unless the press is in an ignored region; the retry must be one.
  test('a press on Try again is not treated as a press on the tile', async function(assert) {
    this.set('button', EmberObject.create({ id: '1_7', label: "lamp", auto_symbol_status: 'failed' }));
    await render(hbs`<AutoSymbolStatus @button={{this.button}} />`);
    var retry = this.element.querySelector('.auto-symbol-status button');
    assert.true(buttonTracker.ignored_region({ target: retry }));
    assert.true(buttonTracker.ignored_region({ target: this.element.querySelector('.auto-symbol-status__text') }));
  });

  // Enter or Space on a tile opens Button Settings (raw_events.js keyup on '.button'; the Modern
  // card's keydown, board-detail.js select_button_key). On Try again they must stay with the button.
  test('Enter and Space on Try again do not reach the tile', async function(assert) {
    this.set('button', EmberObject.create({ id: '1_7', label: "lamp", auto_symbol_status: 'failed' }));
    this.tile_keys = [];
    this.set('tileKey', (event) => { this.tile_keys.push(event.type + ':' + event.key); });
    await render(hbs`<div {{on "keydown" this.tileKey}} {{on "keyup" this.tileKey}}><AutoSymbolStatus @button={{this.button}} /></div>`);
    await triggerKeyEvent('.auto-symbol-status button', 'keydown', 'Enter');
    await triggerKeyEvent('.auto-symbol-status button', 'keyup', 'Enter');
    await triggerKeyEvent('.auto-symbol-status button', 'keydown', ' ');
    await triggerKeyEvent('.auto-symbol-status button', 'keyup', ' ');
    assert.deepEqual(this.tile_keys, []);
  });

  test('a word with no symbol is worded separately and has no retry', async function(assert) {
    this.set('button', EmberObject.create({ id: '1_7', label: "zzqx", auto_symbol_status: 'none' }));
    await render(hbs`<AutoSymbolStatus @button={{this.button}} />`);
    assert.dom('.auto-symbol-status').includesText("No picture found");
    assert.dom('.auto-symbol-status').doesNotIncludeText("failed");
    assert.dom('.auto-symbol-status button').doesNotExist();
  });

  /* F3. A picture picked by web address that never reached the server's storage carries
   * picture_not_saved (services/content-grabbers.js ask_server_to_fetch). Try again asks the
   * server to fetch it; the message goes once the picture is saved. */
  test('a picture not saved says so, and Try again asks the server to fetch it', async function(assert) {
    var image = EmberObject.create({ id: '1_9230', picture_not_saved: true });
    var fetches = [];
    var answer = null;
    window.cg.ask_server_to_fetch = function(img) {
      fetches.push(img);
      return new Promise(function(resolve) { answer = resolve; });
    };
    this.set('button', EmberObject.create({ id: '1_7', label: "lamp", image: image }));
    await render(hbs`<div {{on "click" this.tileClick}}><AutoSymbolStatus @button={{this.button}} /></div>`);
    assert.dom('.auto-symbol-status').includesText("Picture not saved");
    await click('.auto-symbol-status button');
    assert.deepEqual(fetches, [image]);
    assert.strictEqual(this.tile_clicks, 0, 'the click does not reach the tile');
    assert.dom('.auto-symbol-status button').isDisabled('no second request while one runs');
    assert.deepEqual(this.looked_up, [], 'not a symbol lookup');
    set(image, 'picture_not_saved', false);
    answer(image);
    await settled();
    assert.dom('.auto-symbol-status').doesNotExist();
  });

  test('a Try again that fails too keeps the message and can be pressed again', async function(assert) {
    var image = EmberObject.create({ id: '1_9232', picture_not_saved: true });
    var fetches = 0;
    window.cg.ask_server_to_fetch = function(img) { fetches++; return Promise.resolve(img); };
    this.set('button', EmberObject.create({ id: '1_7', label: "lamp", image: image }));
    await render(hbs`<AutoSymbolStatus @button={{this.button}} />`);
    await click('.auto-symbol-status button');
    assert.dom('.auto-symbol-status').includesText("Picture not saved");
    assert.dom('.auto-symbol-status button').isNotDisabled();
    await click('.auto-symbol-status button');
    assert.strictEqual(fetches, 2);
  });

  // F6: the server could not store the picture because it is too large (lib/json_api/image.rb upload_error).
  test('a picture too large to store says so, with no Try again', async function(assert) {
    var image = EmberObject.create({ id: '1_9233', upload_error: 'too_large', picture_not_saved: true });
    this.set('button', EmberObject.create({ id: '1_7', label: "lamp", image: image }));
    await render(hbs`<AutoSymbolStatus @button={{this.button}} />`);
    assert.dom('.auto-symbol-status').includesText("Picture too large. Use one under 10 MB.");
    assert.dom('.auto-symbol-status').doesNotIncludeText("Picture not saved", 'the size message wins');
    assert.dom('.auto-symbol-status button').doesNotExist();
    set(image, 'upload_error', null);
    await settled();
    assert.dom('.auto-symbol-status').includesText("Picture not saved");
  });

  test('a picture too large with no size to name says to use a smaller one', async function(assert) {
    this.set('button', EmberObject.create({ id: '1_7', label: "lamp", image: EmberObject.create({ id: '1_9234', upload_error: 'too_large_no_size' }) }));
    await render(hbs`<AutoSymbolStatus @button={{this.button}} />`);
    assert.dom('.auto-symbol-status').includesText("Picture too large. Use a smaller one.");
    assert.dom('.auto-symbol-status').doesNotIncludeText("10 MB");
    assert.dom('.auto-symbol-status button').doesNotExist();
  });

  test('a picture that is saved shows nothing', async function(assert) {
    this.set('button', EmberObject.create({ id: '1_7', label: "lamp", image: EmberObject.create({ id: '1_9231', picture_not_saved: false }) }));
    await render(hbs`<AutoSymbolStatus @button={{this.button}} />`);
    assert.dom('.auto-symbol-status').doesNotExist();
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
