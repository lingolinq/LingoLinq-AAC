import { module, test } from 'qunit';
import { setupTest } from 'frontend/tests/helpers';
import ModalDialog from 'frontend/components/modal-dialog';

/* The dialog's Tab trap (components/modal-dialog.js keyDown) wraps from the last focusable control to the first. A
 * disabled control cannot take focus, so it must not count as the last: Make a Copy's disabled copy buttons during
 * "Checking user..." made Tab from Cancel leave the dialog.
 * docs/task-management/2026-12-13_copy-dialogs-premium-symbols.md */
module('Unit | Component | modal-dialog Tab trap', function(hooks) {
  setupTest(hooks);

  test('Tab from the last enabled control wraps to the first, past a disabled one', function(assert) {
    assert.expect(2);
    var root = document.createElement('div');
    root.innerHTML = '<button id="trap-first">X</button><button id="trap-cancel">Cancel</button><button id="trap-copy" disabled>Copy</button>';
    document.querySelector('#ember-testing').appendChild(root);
    try {
      document.getElementById('trap-cancel').focus();
      var prevented = false;
      var keyDown = ModalDialog.proto().keyDown;
      keyDown.call({ element: root, isDestroyed: false, isDestroying: false, get: function() { return false; } },
        { keyCode: 9, shiftKey: false, preventDefault: function() { prevented = true; } });
      assert.strictEqual(document.activeElement, document.getElementById('trap-first'), 'focus wraps to the first control');
      assert.true(prevented, 'the browser does not move focus out of the dialog');
    } finally {
      root.remove();
    }
  });
});
