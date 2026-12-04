import { module, test } from 'qunit';
import { setupTest } from 'frontend/tests/helpers';

/*
 * The keyboard-activation instance initializer (app/instance-initializers/keyboard-activation.js) adds a document
 * keydown handler that clicks a focused custom control (role=button, role=link, tabindex) on Space or Enter. Every app
 * instance runs it; in production there is one instance, but each test boots its own, so a handler left by an earlier
 * test's instance clicked the control again: one Space press, one click per instance booted so far. The handler now
 * ends with the instance that added it. The two tests run in order (QUnit keeps a module's order): the first only
 * boots an instance, the second counts clicks from one Space press with its own instance.
 * Task log: docs/task-management/2026-11-29_ember-post-test-pause.md.
 */
module('Unit | Instance Initializer | keyboard-activation ends with its app instance', function(hooks) {
  setupTest(hooks);

  test('an earlier test boots an app instance', function(assert) {
    assert.ok(this.owner, 'booted');
  });

  test('one Space press on a custom button clicks it once', function(assert) {
    assert.expect(2);
    const container = document.getElementById('ember-testing');
    const control = document.createElement('div');
    control.setAttribute('role', 'button');
    control.setAttribute('tabindex', '0');
    let clicks = 0;
    control.addEventListener('click', function() { clicks++; });
    container.appendChild(control);
    try {
      control.focus();
      assert.strictEqual(document.activeElement, control, 'the control has focus');
      control.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', keyCode: 32, bubbles: true }));
      assert.strictEqual(clicks, 1, 'clicked once, by this instance only');
    } finally {
      control.remove();
    }
  });
});
