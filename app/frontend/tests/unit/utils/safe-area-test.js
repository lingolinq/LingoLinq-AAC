import { module, test } from 'qunit';
import { safe_top_px, safe_sides_px, topbar_px } from 'frontend/utils/safe_area';

/* `--safe-top` (app.scss :root) is the status bar's height in the installed app and 0 in a
 * browser. Layout code that sizes the board in JS reads it through safe_top_px(). */
module('Unit | Utility | safe_area', function(hooks) {
  hooks.afterEach(function() {
    ['--safe-top', '--safe-left', '--safe-right'].forEach(function(v) { document.documentElement.style.removeProperty(v); });
  });

  test('reads the status bar height in pixels', function(assert) {
    document.documentElement.style.setProperty('--safe-top', '47px');
    assert.strictEqual(safe_top_px(), 47);
  });

  test('is 0 with no status bar', function(assert) {
    document.documentElement.style.setProperty('--safe-top', '0px');
    assert.strictEqual(safe_top_px(), 0);
  });

  test('reads both side insets of a phone held sideways, added together', function(assert) {
    document.documentElement.style.setProperty('--safe-left', '47px');
    document.documentElement.style.setProperty('--safe-right', '24px');
    assert.strictEqual(safe_sides_px(), 71);
  });

  test('side insets are 0 when there are none', function(assert) {
    assert.strictEqual(safe_sides_px(), 0);
  });

  test('reads :root\'s --topbar-height in pixels, status bar included', function(assert) {
    document.documentElement.style.setProperty('--safe-top', '47px');
    assert.strictEqual(topbar_px(), 68 + 47);
  });
});
