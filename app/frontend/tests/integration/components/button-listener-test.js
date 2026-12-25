import { module, test } from 'qunit';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, settled } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';

// Stopping a screen recording removes Chrome's "Sharing this tab" bar, which grows the window in about eight
// small steps (849 to 905 px, measured on staging 2026-12-21). Each resize used to schedule its own redraw, so
// the board was rebuilt at every step and visibly shuddered.
module('Integration | Component | button listener resize', function(hooks) {
  setupRenderingTest(hooks);

  hooks.beforeEach(function() {
    var context = this;
    context.redraws = 0;
    context.step = 0;
    this.set('computeHeight', function(force) {
      if (force) { context.redraws++; context.redrawnAtStep = context.step; }
    });
  });

  test('a burst of window resizes redraws the board once, after the last one', async function(assert) {
    await render(hbs`<ButtonListener @computeHeight={{this.computeHeight}} />`);
    for (var i = 1; i <= 8; i++) {
      this.step = i;
      window.dispatchEvent(new Event('resize'));
    }
    await settled();
    assert.strictEqual(this.redraws, 1, 'one redraw for the whole burst');
    assert.strictEqual(this.redrawnAtStep, 8, 'after the last step, so the board is sized to the final window');
  });

  test('a single resize still redraws the board', async function(assert) {
    await render(hbs`<ButtonListener @computeHeight={{this.computeHeight}} />`);
    window.dispatchEvent(new Event('resize'));
    await settled();
    assert.strictEqual(this.redraws, 1, 'one redraw');
  });

  test('a resize pending when the board goes away does not redraw it', async function(assert) {
    this.set('shown', true);
    await render(hbs`{{#if this.shown}}<ButtonListener @computeHeight={{this.computeHeight}} />{{/if}}`);
    window.dispatchEvent(new Event('resize'));
    this.set('shown', false);
    await settled();
    assert.strictEqual(this.redraws, 0, 'no redraw after the listener is gone');
  });
});
