import { module, test } from 'qunit';
import { safe_top_px } from 'frontend/utils/safe_area';

/* `--safe-top` (app.scss :root) is the status bar's height in the installed app and 0 in a
 * browser. Layout code that sizes the board in JS reads it through safe_top_px(). */
module('Unit | Utility | safe_area', function(hooks) {
  hooks.afterEach(function() {
    document.documentElement.style.removeProperty('--safe-top');
  });

  test('reads the status bar height in pixels', function(assert) {
    document.documentElement.style.setProperty('--safe-top', '47px');
    assert.strictEqual(safe_top_px(), 47);
  });

  test('is 0 with no status bar', function(assert) {
    document.documentElement.style.setProperty('--safe-top', '0px');
    assert.strictEqual(safe_top_px(), 0);
  });
});
