import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, settled } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import * as QUnit from 'qunit';

/* THE register-element MODIFIER (2026-12-19, modifiers/register-element.js). The phone menu hands its
 * list to the account rail through it (components/user-pill-nav.js `offerAccountSlot`), so the rail's
 * rows land in whichever list is live. Both calls are deferred to a microtask; these pin what the
 * callback receives on insert, on removal, and when the element is replaced (review 2026-12-29: the
 * modifier had no test). */
QUnit.module('Integration | Modifier | register-element', function(hooks) {
  setupRenderingTest(hooks);

  QUnit.test('it hands the element over after insert, and null with the element on removal', async function(assert) {
    var calls = [];
    this.set('show', true);
    this.set('cb', function(el, leaving) { calls.push([el, leaving]); });
    await render(hbs`{{#if this.show}}<ul data-test-list {{register-element this.cb}}></ul>{{/if}}`);
    await Promise.resolve();
    var list = this.element.querySelector('[data-test-list]');
    assert.strictEqual(calls.length, 1, 'called once on insert');
    assert.strictEqual(calls[0][0], list, 'with the rendered element');

    this.set('show', false);
    await settled();
    await Promise.resolve();
    assert.strictEqual(calls.length, 2, 'called again on removal');
    assert.strictEqual(calls[1][0], null, 'with null');
    assert.strictEqual(calls[1][1], list, 'and the element that left');
  });

  QUnit.test('a slot kept by the take-back rule ends on the live element when one is replaced', async function(assert) {
    var slot = null;
    this.set('which', 'a');
    // The same rule as user-pill-nav.js offerAccountSlot: take the new one; clear only if it still holds the leaver.
    this.set('cb', function(el, leaving) {
      if (el) { slot = el; } else if (slot === leaving) { slot = null; }
    });
    await render(hbs`{{#if (is-equal this.which "a")}}<ul data-test-a {{register-element this.cb}}></ul>{{else}}<ul data-test-b {{register-element this.cb}}></ul>{{/if}}`);
    await Promise.resolve();
    assert.strictEqual(slot, this.element.querySelector('[data-test-a]'), 'the first list');

    this.set('which', 'b');
    await settled();
    await Promise.resolve();
    assert.strictEqual(slot, this.element.querySelector('[data-test-b]'), 'the replacement, whichever call lands first');
  });

  QUnit.test('it does nothing without a function', async function(assert) {
    await render(hbs`<ul data-test-list {{register-element null}}></ul>`);
    await Promise.resolve();
    assert.dom('[data-test-list]').exists('renders without throwing');
  });
});
