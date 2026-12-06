import { module, test } from 'qunit';
import labelFit from 'frontend/utils/label_fit';

/* The Basic (classic) board shows each label on one line at the board's text size and clips what
 * does not fit (`.button span.button-label` in app.scss). A single long word on a narrow button
 * then read as a different word ("downstairs" as "downsta"). applyClassic shrinks only a label
 * that does not fit, down to label_fit's 9px floor; labels that fit keep the board's size, and
 * text-only buttons (holder `.no_image`) keep their own fitting.
 */
module('Unit | Utility | label_fit classic board labels', function(hooks) {
  hooks.beforeEach(function() {
    this.board = document.createElement('div');
    this.board.className = 'board';
    document.body.appendChild(this.board);
  });
  hooks.afterEach(function() {
    this.board.remove();
  });

  function addButton(board, label, width, holderClass) {
    var btn = document.createElement('a');
    btn.className = 'button';
    btn.style.cssText = 'display: block; position: relative; width: ' + width + 'px; height: 60px; font-family: serif;';
    var holder = document.createElement('div');
    holder.className = holderClass || 'button-label-holder';
    var span = document.createElement('span');
    span.className = 'button-label';
    span.style.cssText = 'display: block; max-width: 100%; white-space: nowrap; overflow: hidden;';
    span.textContent = label;
    holder.appendChild(span);
    btn.appendChild(holder);
    board.appendChild(btn);
    return span;
  }

  function fontPx(el) { return parseFloat(window.getComputedStyle(el).fontSize); }

  test('a label that does not fit is shrunk until the whole word shows', function(assert) {
    var label = addButton(this.board, 'downstairs', 50);
    var board_size = fontPx(label);
    assert.ok(label.scrollWidth > label.clientWidth + 1, 'precondition: clipped at the board size');
    labelFit.applyClassic(this.board);
    assert.ok(label.scrollWidth <= label.clientWidth + 1, 'the whole word fits');
    assert.ok(fontPx(label) < board_size, 'smaller than the board size (' + board_size + 'px; now ' + fontPx(label) + 'px)');
    assert.ok(fontPx(label) >= 9, 'not below the 9px floor');
  });

  test('a label that fits keeps the board size', function(assert) {
    var label = addButton(this.board, 'home', 120);
    var board_size = fontPx(label);
    labelFit.applyClassic(this.board);
    assert.strictEqual(fontPx(label), board_size);
    assert.strictEqual(label.style.getPropertyValue('font-size'), '', 'no inline size written');
  });

  test('a word too long even at the floor stops at 9px', function(assert) {
    var label = addButton(this.board, 'supercalifragilisticexpialidocious', 30);
    assert.ok(label.scrollWidth > label.clientWidth + 1, 'precondition: clipped at the board size');
    labelFit.applyClassic(this.board);
    assert.strictEqual(fontPx(label), 9);
  });

  /* Dense grids give the label horizontal padding (`.really_small_text span.button-label`, padding
     3px 10px). The first estimate scales by width including that padding, so it lands too large and
     the fit has to keep stepping down; a short word can need more than a fixed number of steps. */
  test('a padded label on a dense grid keeps stepping down until it fits or reaches the floor', function(assert) {
    var widths = [26, 28, 30, 32, 34, 36, 38, 40, 42];
    for(var i = 0; i < widths.length; i++) {
      var label = addButton(this.board, 'Ill', widths[i]);
      label.style.padding = '3px 10px';
      label.style.fontSize = '';
      label.closest('.button').style.fontSize = '14px';
      labelFit.applyClassic(this.board);
      var fitted = label.scrollWidth <= label.clientWidth + 1 || fontPx(label) === 9;
      assert.true(fitted, widths[i] + 'px button: fits or stops at 9px (now ' + fontPx(label) + 'px, needs ' + label.scrollWidth + ' of ' + label.clientWidth + ')');
      label.closest('.button').remove();
    }
  });

  test('text-only buttons are left to their own fitting', function(assert) {
    var label = addButton(this.board, 'downstairs', 50, 'button-label-holder no_image');
    assert.ok(label.scrollWidth > label.clientWidth + 1, 'precondition: it would be shrunk if it were a labelled button');
    labelFit.applyClassic(this.board);
    assert.strictEqual(label.style.getPropertyValue('font-size'), '');
  });

  test('a re-fit after the button grows returns the label to the board size', function(assert) {
    var label = addButton(this.board, 'downstairs', 50);
    var board_size = fontPx(label);
    labelFit.applyClassic(this.board);
    assert.ok(fontPx(label) < board_size, 'shrunk while narrow');
    label.closest('.button').style.width = '200px';
    labelFit.applyClassic(this.board);
    assert.strictEqual(fontPx(label), board_size, 'full size once it fits again');
  });
});
