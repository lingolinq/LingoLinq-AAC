import { module, test } from 'qunit';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, fillIn, triggerKeyEvent } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import EmberObject from '@ember/object';
import editManager from 'frontend/utils/edit_manager';

/* #1399 section 3. On a board in edit mode, Enter after a tile label dropped focus to <body>
 * (label-field.js handleKeyDown blurred the field), so the next word typed went nowhere, and Tab
 * went to the browser's own next stop: the next tile's <a tabindex="0">, never its label. Enter now
 * saves the label, starts the automatic symbol, and moves to the next EMPTY tile's label; Tab and
 * Shift+Tab move to the next and previous tile's label. The markup below is the Basic page's
 * (templates/board/index.hbs edit branch): a focusable <a class="button" data-id> per tile. */
module('Integration | Component | label-field keyboard', function(hooks) {
  setupRenderingTest(hooks);

  hooks.beforeEach(function() {
    var buttons = {
      '1': EmberObject.create({ id: '1', label: "" }),
      '2': EmberObject.create({ id: '2', label: "Go" }),
      '3': EmberObject.create({ id: '3', label: "" }),
      '4': EmberObject.create({ id: '4', label: "" })
    };
    this.buttons = buttons;
    this.changed = [];
    this.looked_up = [];
    this.originals = { find_button: editManager.find_button, change_button: editManager.change_button, lucky_symbol: editManager.lucky_symbol, clear_text_edit: editManager.clear_text_edit };
    editManager.find_button = (id) => buttons[id];
    editManager.change_button = (id, opts) => { this.changed.push([id, opts.label]); buttons[id].set('label', opts.label); };
    editManager.lucky_symbol = (id) => { this.looked_up.push(id); };
    editManager.clear_text_edit = () => {};
  });

  hooks.afterEach(function() {
    Object.assign(editManager, this.originals);
  });

  function renderGrid() {
    return render(hbs`
      <div class="board">
        <div class="button_row">
          <a href="#" class="button" data-id="1" tabindex="0"><LabelField @value="" class="button-label" /></a>
          <a href="#" class="button" data-id="2" tabindex="0"><LabelField @value="Go" class="button-label" /></a>
          <a href="#" class="button" data-id="3" tabindex="0"><LabelField @value="" class="button-label" /></a>
          <a href="#" class="button" data-id="4" tabindex="0"><LabelField @value="" class="button-label" /></a>
        </div>
      </div>
    `);
  }

  var input = (id) => document.querySelector(`[data-id="${id}"] input.button-label`);

  test('Enter saves the label, looks up its symbol, and moves to the next empty tile', async function(assert) {
    await renderGrid();
    input('1').focus();
    await fillIn(input('1'), 'cup');
    await triggerKeyEvent(input('1'), 'keydown', 'Enter');
    assert.deepEqual(this.changed[0], ['1', 'cup']);
    assert.true(this.looked_up.includes('1'));
    assert.strictEqual(document.activeElement, input('3'), 'skips tile 2, which has a label');
    await fillIn(input('3'), 'hat');
    await triggerKeyEvent(input('3'), 'keydown', 'Enter');
    assert.true(this.changed.some((c) => c[0] === '3' && c[1] === 'hat'));
    assert.strictEqual(document.activeElement, input('4'));
  });

  test('Enter on the last empty tile goes back to an earlier empty tile, or lets go when none is left', async function(assert) {
    await renderGrid();
    this.buttons['1'].set('label', "a");
    this.buttons['3'].set('label', "b");
    input('4').focus();
    await fillIn(input('4'), 'd');
    await triggerKeyEvent(input('4'), 'keydown', 'Enter');
    assert.strictEqual(document.activeElement, document.body, 'no empty tile left: the field lets go, as before');
  });

  test('Tab and Shift+Tab move between tile labels, never onto the tile links', async function(assert) {
    await renderGrid();
    input('1').focus();
    await triggerKeyEvent(input('1'), 'keydown', 'Tab');
    assert.strictEqual(document.activeElement, input('2'));
    await triggerKeyEvent(input('2'), 'keydown', 'Tab');
    assert.strictEqual(document.activeElement, input('3'));
    await triggerKeyEvent(input('3'), 'keydown', 'Tab', { shiftKey: true });
    assert.strictEqual(document.activeElement, input('2'));
  });

  test('Tab on the last tile and Shift+Tab on the first leave the grid normally', async function(assert) {
    await renderGrid();
    var prevented = [];
    var listen = (e) => { prevented.push(e.defaultPrevented); };
    document.addEventListener('keydown', listen);
    try {
      input('4').focus();
      await triggerKeyEvent(input('4'), 'keydown', 'Tab');
      input('1').focus();
      await triggerKeyEvent(input('1'), 'keydown', 'Tab', { shiftKey: true });
      input('2').focus();
      await triggerKeyEvent(input('2'), 'keydown', 'Tab');
    } finally {
      document.removeEventListener('keydown', listen);
    }
    assert.deepEqual(prevented, [false, false, true], 'only the Tab that has a tile to go to is taken over');
  });

  /* #1399 section 5, found in the browser: Enter started the lookup and then moved focus (or blurred),
   * and leaving the field started it again, so every word cost two symbol searches (develop too: Enter
   * called lucky_symbol and then blur()). The lookup now runs once, from the focusout handler. */
  test('Enter looks up the symbol once, whether focus moves on or lets go', async function(assert) {
    await renderGrid();
    input('1').focus();
    await fillIn(input('1'), 'cup');
    await triggerKeyEvent(input('1'), 'keydown', 'Enter');
    assert.deepEqual(this.looked_up.filter((id) => id === '1'), ['1'], 'moved to the next empty tile');
    this.buttons['3'].set('label', "b");
    this.buttons['4'].set('label', "c");
    input('3').focus();
    await fillIn(input('3'), 'hat');
    await triggerKeyEvent(input('3'), 'keydown', 'Enter');
    assert.deepEqual(this.looked_up.filter((id) => id === '3'), ['3'], 'no empty tile left, the field let go');
  });

  test('leaving a field without Enter looks up the symbol once', async function(assert) {
    await renderGrid();
    input('1').focus();
    await fillIn(input('1'), 'cup');
    input('1').blur();
    assert.deepEqual(this.looked_up.filter((id) => id === '1'), ['1']);
  });

  /* When focus cannot move to the next empty tile, the field lets go so its one focusout starts the
   * lookup (label-field.js Enter fallback); _focusTileLabel's frame re-check then moves focus on. */
  test('Enter when the next tile cannot take focus still looks up once', async function(assert) {
    await renderGrid();
    var next = input('3');
    var realFocus = next.focus;
    next.focus = function() {};
    input('1').focus();
    await fillIn(input('1'), 'cup');
    await triggerKeyEvent(input('1'), 'keydown', 'Enter');
    next.focus = realFocus;
    assert.notStrictEqual(document.activeElement, input('1'), 'the field let go');
    assert.deepEqual(this.looked_up.filter((id) => id === '1'), ['1']);
  });

  /* Codex review of #1404 (P2): a label field outside any board, such as the Button Stash dialog's
   * (components/button-stash.hbs, same `button-label` class), searched the whole document, so Enter
   * or Tab could move focus to an empty tile behind the open dialog. Outside a board there is no tile
   * order: Enter lets go and Tab keeps the browser's own order. */
  test('a label field outside any board never moves focus onto a board tile', async function(assert) {
    assert.expect(3);
    await render(hbs`
      <div class="board">
        <div class="button_row">
          <a href="#" class="button" data-id="1" tabindex="0"><LabelField @value="" class="button-label" /></a>
          <a href="#" class="button" data-id="3" tabindex="0"><LabelField @value="" class="button-label" /></a>
        </div>
      </div>
      <div class="stash-dialog">
        <div data-id="4"><LabelField @value="" class="button-label" /></div>
      </div>
    `);
    var stash = document.querySelector('.stash-dialog input.button-label');
    var prevented = [];
    var listen = (e) => { prevented.push(e.defaultPrevented); };
    document.addEventListener('keydown', listen);
    try {
      stash.focus();
      await triggerKeyEvent(stash, 'keydown', 'Tab');
      assert.strictEqual(document.activeElement, stash, 'Tab did not jump to a board tile');
      await fillIn(stash, 'cup');
      await triggerKeyEvent(stash, 'keydown', 'Enter');
    } finally {
      document.removeEventListener('keydown', listen);
    }
    assert.false(prevented[0], 'Tab keeps the browser order');
    var onTile = !!(document.activeElement && document.activeElement.closest('.board'));
    assert.false(onTile, 'Enter did not move focus onto a board tile');
  });
});
