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
    assert.expect(widths.length);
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

  /* A folder, link or app button carries a corner marker (`.action_container`, absolutely positioned
     at the top corner, over the label when the label is on top). The label has to fit in the space
     the marker leaves free, not run underneath it. */
  function addMarker(label, opts) {
    var marker = document.createElement('div');
    marker.className = 'action_container folder';
    marker.style.cssText = 'position: absolute; top: ' + (opts.top || 0) + 'px; right: 0; width: ' + (opts.width || 15) + 'px; height: ' + (opts.height || 28) + 'px; visibility: visible; display: block;';
    label.closest('.button').appendChild(marker);
    return marker;
  }
  function overlaps(a, b) { return a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom; }
  function textRect(label) {
    var range = document.createRange();
    range.selectNodeContents(label);
    return range.getBoundingClientRect();
  }

  test('a label under a folder corner fits in the space the corner leaves', function(assert) {
    var label = addButton(this.board, 'Top Page', 72, 'button-label-holder top');
    var marker = addMarker(label, {});
    assert.ok(overlaps(textRect(label), marker.getBoundingClientRect()), 'precondition: the text runs under the corner');
    labelFit.applyClassic(this.board);
    assert.notOk(overlaps(textRect(label), marker.getBoundingClientRect()), 'the text is clear of the corner');
    assert.ok(textRect(label).left >= label.getBoundingClientRect().left - 1, 'and still starts inside the label');
  });

  test('a word that fits the full width but reaches the corner when centred is moved clear of it', function(assert) {
    var label = addButton(this.board, 'hall', 120, 'button-label-holder top');
    var marker = addMarker(label, { width: 52 });
    var board_size = fontPx(label);
    assert.ok(overlaps(textRect(label), marker.getBoundingClientRect()), 'precondition: centred, it reaches the corner');
    labelFit.applyClassic(this.board);
    assert.notOk(overlaps(textRect(label), marker.getBoundingClientRect()), 'the text is clear of the corner');
    assert.strictEqual(fontPx(label), board_size, 'without shrinking: there is room beside the corner');
  });

  test('a corner that does not reach the label leaves it alone', function(assert) {
    var label = addButton(this.board, 'Top Page', 200, 'button-label-holder top');
    var marker = addMarker(label, { top: 40, height: 15 });
    assert.notOk(overlaps(label.getBoundingClientRect(), marker.getBoundingClientRect()), 'precondition: the corner is below the label');
    var board_size = fontPx(label);
    labelFit.applyClassic(this.board);
    assert.strictEqual(fontPx(label), board_size);
    assert.strictEqual(label.style.getPropertyValue('padding-right'), '', 'no room reserved');
  });

  /* A narrow button with the standard 30px marker (link, app, webhook; `.action` is 30x30, pinned 2px
     from the right in app.scss): the marker starts left of the label's middle but is still on the
     right, so the room goes on the right. Reserving it on the left would leave the word no room. */
  test('a wide marker on a narrow button is still treated as a right-hand marker', function(assert) {
    var label = addButton(this.board, 'go', 58, 'button-label-holder top');
    var marker = addMarker(label, { width: 30, height: 30 });
    marker.style.right = '2px';
    var lr = label.getBoundingClientRect(), mr = marker.getBoundingClientRect();
    assert.ok(mr.left < (lr.left + lr.right) / 2, 'precondition: the marker starts left of the label\'s middle');
    labelFit.applyClassic(this.board);
    assert.strictEqual(label.style.getPropertyValue('padding-left'), '', 'no room taken on the left');
    assert.notOk(overlaps(textRect(label), marker.getBoundingClientRect()), 'the word is clear of the marker');
    assert.ok(textRect(label).width > 0, 'and still shows');
    assert.ok(fontPx(label) >= 9, 'at 9px or more');
  });

  /* Even narrower: a 12-column board on a phone (~32px buttons) with the 30px marker. Its centre is now
     left of the button's centre too, yet it is still pinned to the right (`.action_container { right:
     2px }`; no marker is ever placed on the left, and there is no right-to-left board layout). */
  test('a marker on a button barely wider than it is still a right-hand marker', function(assert) {
    var label = addButton(this.board, 'go', 32, 'button-label-holder top');
    var marker = addMarker(label, { width: 30, height: 30 });
    marker.style.right = '2px';
    var br = label.closest('.button').getBoundingClientRect(), mr = marker.getBoundingClientRect();
    assert.ok((mr.left + mr.right) / 2 < (br.left + br.right) / 2, 'precondition: the marker\'s centre is left of the button\'s');
    labelFit.applyClassic(this.board);
    assert.strictEqual(label.style.getPropertyValue('padding-left'), '', 'no room taken on the left');
    assert.ok(Math.abs(textRect(label).left - label.getBoundingClientRect().left) <= 1, 'the word starts at the left edge');
  });

  /* When the marker reaches across the whole label there is no room beside it. The word then goes to the
     floor: at 9px from the left edge more of it shows than at full size. */
  test('a marker as wide as the label sends the word to the floor', function(assert) {
    var label = addButton(this.board, 'keyboard', 30, 'button-label-holder top');
    var marker = addMarker(label, { width: 30, height: 30 });
    marker.style.right = '0px';
    labelFit.applyClassic(this.board);
    assert.strictEqual(fontPx(label), 9);
  });

  /* The highlighted-button feature (services/app-state.js highlight_selected_button) appends a jQuery
     clone of a fitted button to the board, which copies its inline padding but not JS properties. A
     re-fit must clear the clone's copied room and work it out again, not keep it as the label's own: if
     the clone's marker reaches less far, its padding has to follow. */
  test('a cloned button\'s copied corner room is worked out again, not kept', function(assert) {
    var label = addButton(this.board, 'Top Page', 72, 'button-label-holder top');
    addMarker(label, { width: 20 });
    labelFit.applyClassic(this.board);
    var room = parseFloat(label.style.getPropertyValue('padding-right'));
    assert.ok(room > 0, 'precondition: room was reserved for the corner');
    var clone = label.closest('.button').cloneNode(true);
    this.board.appendChild(clone);
    clone.querySelector('.action_container').style.width = '10px';
    labelFit.applyClassic(this.board);
    var clone_label = clone.querySelector('.button-label');
    var reach = Math.ceil(clone_label.getBoundingClientRect().right - clone.querySelector('.action_container').getBoundingClientRect().left);
    assert.ok(reach < room, 'precondition: the clone\'s marker reaches less far (' + reach + ' < ' + room + ')');
    assert.strictEqual(parseFloat(clone_label.style.getPropertyValue('padding-right')), reach, 'the clone\'s room follows its own marker');
  });

  /* Dense grids pad labels on both sides in CSS (`.really_small_text span.button-label`, 10px). The
     marker's reach is measured from the label's edge, so the room needed is the larger of the two,
     not both added together (which over-shrinks the densest grids). */
  test('a label with its own side padding reserves the larger of its padding and the corner', function(assert) {
    var style = document.createElement('style');
    style.textContent = '.lf-test-pad .button span.button-label { padding-left: 10px !important; padding-right: 10px !important; }';
    document.head.appendChild(style);
    this.board.classList.add('lf-test-pad');
    var label = addButton(this.board, 'Top Page', 120, 'button-label-holder top');
    var marker = addMarker(label, { width: 13 });
    var reach = Math.ceil(label.getBoundingClientRect().right - marker.getBoundingClientRect().left);
    assert.ok(reach > 10, 'precondition: the corner reaches past the label\'s own padding (' + reach + 'px)');
    labelFit.applyClassic(this.board);
    assert.strictEqual(parseFloat(window.getComputedStyle(label).paddingRight), reach, 'room = the corner\'s reach, not padding + reach');
    style.remove();
  });

  /* In edit mode the marker's icon (`.action`, with padding and a border) paints below the marker's
     own box. What covers the label is the icon, so the icon counts as the marker. */
  test('a marker whose icon reaches below its box is measured by the icon', function(assert) {
    var label = addButton(this.board, 'Top Page', 72);
    var marker = addMarker(label, { width: 30, height: 20 });
    var icon = document.createElement('span');
    icon.className = 'action';
    icon.style.cssText = 'display: block; width: 30px; height: 60px;';
    marker.appendChild(icon);
    assert.notOk(overlaps(label.getBoundingClientRect(), marker.getBoundingClientRect()), 'precondition: the marker\'s box does not reach the label');
    assert.ok(overlaps(textRect(label), icon.getBoundingClientRect()), 'precondition: its icon covers the text');
    labelFit.applyClassic(this.board);
    assert.notOk(overlaps(textRect(label), icon.getBoundingClientRect()), 'the text is clear of the icon');
  });

  /* Traci, 2026-12-06: on a dense board a word can be too long for the room beside the corner even at
     the 9px floor (Quick Core 60 at phone width: 27px of room, "know" needs 34px). Such a word may run
     under the corner, so as much of it as possible shows. Measured on that board: keeping it at 9px
     from the label's left edge leaves the least under the corner ("help" 2.3px); giving it the full
     width back let it grow and pushed its last letters under the corner ("help" at 12px, 8.6px). So it
     stays at the floor with the corner room kept, and only what will not fit runs under the corner. */
  test('a word too long beside the corner even at the floor stays at 9px from the left edge', function(assert) {
    var label = addButton(this.board, 'keyboard', 40, 'button-label-holder top');
    addMarker(label, { width: 15 });
    labelFit.applyClassic(this.board);
    assert.strictEqual(fontPx(label), 9, 'at the floor, not grown back');
    assert.notStrictEqual(label.style.getPropertyValue('padding-right'), '', 'the corner room is kept');
    assert.ok(Math.abs(textRect(label).left - label.getBoundingClientRect().left) <= 1, 'the word starts at the left edge, so the least of it is under the corner');
  });

  /* A button can become text-only in place (edit mode re-classes the label's holder `.no_image` and
     keeps the same label element). Its earlier corner room and size must be cleared, not left behind
     pushing the text-only label off centre. */
  test('a label that becomes text-only in place loses its earlier fit', function(assert) {
    var label = addButton(this.board, 'Top Page', 72, 'button-label-holder top');
    addMarker(label, {});
    labelFit.applyClassic(this.board);
    assert.notStrictEqual(label.style.getPropertyValue('padding-right'), '', 'precondition: room was reserved');
    label.parentNode.classList.add('no_image');
    labelFit.applyClassic(this.board);
    assert.strictEqual(label.style.getPropertyValue('padding-right'), '', 'the corner room is cleared');
    assert.strictEqual(label.style.getPropertyValue('font-size'), '', 'and its size handed back to CSS');
  });

  test('text-only buttons are left to their own fitting', function(assert) {
    var label = addButton(this.board, 'downstairs', 50, 'button-label-holder no_image');
    assert.ok(label.scrollWidth > label.clientWidth + 1, 'precondition: it would be shrunk if it were a labelled button');
    labelFit.applyClassic(this.board);
    assert.strictEqual(label.style.getPropertyValue('font-size'), '');
  });

  /* A text-only button's label carries the size it was fitted to when it was built (capabilities.fit_text,
     inline `font-size` from utils/button.js / models/board.js). The classic fit must not clear it. */
  test('a text-only label keeps the size it was built with', function(assert) {
    var label = addButton(this.board, 'downstairs', 50, 'button-label-holder no_image');
    label.style.fontSize = '23px';
    labelFit.applyClassic(this.board);
    assert.strictEqual(label.style.getPropertyValue('font-size'), '23px');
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
