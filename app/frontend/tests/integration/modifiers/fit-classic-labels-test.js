import { module, test } from 'qunit';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, waitUntil } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import { htmlSafe } from '@ember/template';

/* {{fit-classic-labels}} sits on the board container in templates/board/index.hbs (the Basic board,
 * routes/user/board-alt/index.js, and the older board page). The buttons inside it are redrawn by
 * several renderers (the template, the cached fast_html, the speak-mode builder), so it fits labels
 * when it is inserted and again whenever buttons are added or label text changes, rather than relying
 * on any one renderer to call it. */
module('Integration | Modifier | fit-classic-labels', function(hooks) {
  setupRenderingTest(hooks);

  var BUTTON = '<a class="button" style="display: block; position: relative; width: 50px; height: 60px; font-family: serif;"><div class="button-label-holder"><span class="button-label" style="display: block; max-width: 100%; white-space: nowrap; overflow: hidden;">downstairs</span></div></a>';

  // Fitted: an inline size was written (the label overflowed and was shrunk) and the word now fits. Checking
  // only that it fits would pass for a label that had room all along.
  function fits(label) { return label.style.getPropertyValue('font-size') !== '' && label.scrollWidth <= label.clientWidth + 1; }

  // Let the fit scheduled on insert run first, so a later change is only fitted if the observer saw it.
  function nextFrames() {
    return new Promise(function(resolve) { window.requestAnimationFrame(function() { window.requestAnimationFrame(resolve); }); });
  }

  test('fits the labels present when the board is drawn', async function(assert) {
    this.set('html', htmlSafe(BUTTON));
    await render(hbs`<div id="b" class="board" {{fit-classic-labels}}>{{this.html}}</div>`);
    var label = this.element.querySelector('#b .button-label');
    await waitUntil(function() { return fits(label); }, { timeout: 2000 }).catch(function() {});
    assert.true(fits(label), '"downstairs" shows whole on a 50px button');
  });

  test('fits buttons added after the board was drawn', async function(assert) {
    await render(hbs`<div id="b" class="board" {{fit-classic-labels}}></div>`);
    await nextFrames();
    var board = this.element.querySelector('#b');
    board.insertAdjacentHTML('beforeend', BUTTON);
    var label = board.querySelector('.button-label');
    await waitUntil(function() { return fits(label); }, { timeout: 2000 }).catch(function() {});
    assert.true(fits(label), 'a redrawn button is fitted too');
  });

  test('re-fits a label whose text changes', async function(assert) {
    this.set('html', htmlSafe(BUTTON.replace('downstairs', 'up')));
    await render(hbs`<div id="b" class="board" {{fit-classic-labels}}>{{this.html}}</div>`);
    await nextFrames();
    var label = this.element.querySelector('#b .button-label');
    assert.strictEqual(label.style.getPropertyValue('font-size'), '', 'precondition: "up" fits, no inline size');
    label.firstChild.nodeValue = 'downstairs';
    await waitUntil(function() { return fits(label); }, { timeout: 2000 }).catch(function() {});
    assert.true(fits(label), 'the longer word is fitted');
  });
});
