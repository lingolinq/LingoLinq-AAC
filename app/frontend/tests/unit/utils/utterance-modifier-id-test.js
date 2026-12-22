import { module, test } from 'qunit';
import { setupTest } from 'frontend/tests/helpers';
import utterance from 'frontend/utils/utterance';
import Button from 'frontend/utils/button';

/*
 * utterance.modify_button (utils/utterance.js) skips a modifier that the word already holds: same button_id and same
 * mod_id. The id was Math.round(Math.random() * 9999), so two DIFFERENT modifiers sometimes drew the same id and the
 * second was dropped ("c" "+a" "+n" ":plural" gave "can" or "cas"; CI runs 46555046184 and 46449056987). Math.random is
 * pinned here so a shared draw happens every time; each modifier must still apply. The guard itself must keep working:
 * the same modifier applied again is skipped.
 * Task log: docs/task-management/2026-11-30_utterance-modifier-id-collision.md.
 */
module('Unit | Utility | utterance modifier ids', function(hooks) {
  setupTest(hooks);
  hooks.beforeEach(function() { Button.load_actions(); });

  function withPinnedRandom(fn) {
    const realRandom = Math.random;
    Math.random = function() { return 0.5; };
    try { return fn(); } finally { Math.random = realRandom; }
  }

  test('two modifiers that draw the same random number both apply', function(assert) {
    const res = withPinnedRandom(function() {
      const can = utterance.modify_button({ label: 'ca', vocalization: 'ca', in_progress: true }, { label: '+n' });
      return utterance.modify_button(can, { vocalization: ':plural' });
    });
    assert.strictEqual(res.label, 'cans');
  });

  test('five letter modifiers in a row all apply', function(assert) {
    const res = withPinnedRandom(function() {
      let word = { label: 'b', vocalization: 'b', in_progress: true };
      for (let i = 0; i < 5; i++) { word = utterance.modify_button(word, { label: '+a' }); }
      return word;
    });
    assert.strictEqual(res.label, 'baaaaa');
  });

  test('a new modifier does not collide with a numeric id stored before this change', function(assert) {
    // Sentences stored on a device (working_vocalization) or synced from one keep their old numeric ids.
    const stored = { label: 'can', vocalization: 'can', modifications: [{ label: '+n', mod_id: Math.round(0.5 * 9999) }] };
    const res = withPinnedRandom(function() { return utterance.modify_button(stored, { vocalization: ':plural' }); });
    assert.strictEqual(res.label, 'cans');
  });

  test('the same modifier applied again is still skipped', function(assert) {
    const plusN = { label: '+n' };
    const once = utterance.modify_button({ label: 'ca', vocalization: 'ca', in_progress: true }, plusN);
    const again = utterance.modify_button(once, plusN);
    assert.strictEqual(once.label, 'can', 'applied once');
    assert.strictEqual(again.label, 'can', 'not applied a second time');
  });
});
