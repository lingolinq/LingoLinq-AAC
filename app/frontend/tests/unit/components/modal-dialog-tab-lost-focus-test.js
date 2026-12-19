import { module, test } from 'qunit';
import { setupTest } from 'frontend/tests/helpers';
import $ from 'jquery';
import ModalDialog, { lostFocusability, tabbableBeside } from 'frontend/components/modal-dialog';

/* Many dialogs end on a button that disables itself while it saves. Once it has, the next Tab left the dialog:
 * WebKit keeps focus on the disabled button (components/modal-dialog.js keyDown), and Chromium and Firefox move
 * it to the page body, where only the document listener (_tabFromBody) sees the key. Both now move focus to the
 * control beside the one that lost it, wrapping at the ends of the dialog. e2e/copy-dialog-premium.spec.js drives
 * the same case with real Tab presses. docs/task-management/2026-12-13_copy-dialogs-premium-symbols.md */
module('Unit | Component | modal-dialog Tab after the focused control disables itself', function(hooks) {
  setupTest(hooks);

  function dialog() {
    var root = document.createElement('div');
    root.innerHTML = '<button id="lost-close">X</button><h2 id="lost-title" tabindex="-1">Title</h2>' +
      '<p id="lost-text">Text</p><button id="lost-cancel">Cancel</button><button id="lost-save">Save</button>';
    document.querySelector('#ember-testing').appendChild(root);
    return root;
  }
  function tab(shiftKey) {
    var event = { keyCode: 9, shiftKey: !!shiftKey, prevented: false };
    event.preventDefault = function() { event.prevented = true; };
    return event;
  }
  var context = function(root, lastFocused) {
    return { element: root, isDestroyed: false, isDestroying: false, _lastFocused: lastFocused, get: function() { return false; } };
  };
  var byId = function(id) { return document.getElementById(id); };

  test('focus on the page body after the last button disabled itself: Tab wraps to the first control', function(assert) {
    assert.expect(2);
    var root = dialog();
    try {
      var save = byId('lost-save');
      save.disabled = true;
      document.activeElement.blur();
      var event = tab();
      ModalDialog.proto()._tabFromBody.call(context(root, save), event);
      assert.strictEqual(document.activeElement, byId('lost-close'), 'focus wraps to the first control');
      assert.true(event.prevented, 'the browser does not move focus out of the dialog');
    } finally {
      root.remove();
    }
  });

  test('focus on the page body: Shift+Tab goes to the control before the one that disabled itself', function(assert) {
    assert.expect(2);
    var root = dialog();
    try {
      var save = byId('lost-save');
      save.disabled = true;
      document.activeElement.blur();
      var event = tab(true);
      ModalDialog.proto()._tabFromBody.call(context(root, save), event);
      assert.strictEqual(document.activeElement, byId('lost-cancel'), 'focus goes to Cancel');
      assert.true(event.prevented);
    } finally {
      root.remove();
    }
  });

  test('focus on the page body after a click on dialog text: the browser keeps the Tab', function(assert) {
    assert.expect(1);
    var root = dialog();
    try {
      document.activeElement.blur();
      var event = tab();
      ModalDialog.proto()._tabFromBody.call(context(root, byId('lost-cancel')), event);
      assert.false(event.prevented, 'the last control focused can still take focus, so nothing changes');
    } finally {
      root.remove();
    }
  });

  // WebKit keeps focus on the disabled button; Chrome, which runs these tests, will not, so keyDown's decision is
  // checked through the two helpers it calls with document.activeElement.
  test('focus still on the button that disabled itself (WebKit): Tab wraps to the first control', function(assert) {
    assert.expect(5);
    var root = dialog();
    try {
      var save = byId('lost-save');
      save.disabled = true;
      var tabbable = $(root).find('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])').filter(':visible').not(':disabled');
      assert.true(lostFocusability(save, root, tabbable), 'the disabled Save lost focusability');
      assert.false(lostFocusability(byId('lost-cancel'), root, tabbable), 'Cancel did not');
      assert.false(lostFocusability(byId('lost-title'), root, tabbable), 'a heading focused for reading is not a Tab stop');
      assert.strictEqual(tabbableBeside(tabbable, save, false), byId('lost-close'), 'Tab wraps to the first control');
      assert.strictEqual(tabbableBeside(tabbable, save, true), byId('lost-cancel'), 'Shift+Tab goes to Cancel');
    } finally {
      root.remove();
    }
  });

  // A failed save turns the saving flag off again (confirm-remove-goal.js confirm), so the button is enabled by the
  // time the person presses Tab, and focus is still on the page body.
  test('focus on the page body after a failed save re-enabled the last button: Tab wraps to the first control', function(assert) {
    assert.expect(2);
    var root = dialog();
    try {
      document.activeElement.blur();
      var event = tab();
      ModalDialog.proto()._tabFromBody.call(context(root, byId('lost-save')), event);
      assert.strictEqual(document.activeElement, byId('lost-close'), 'focus wraps to the first control');
      assert.true(event.prevented, 'the browser does not move focus out of the dialog');
    } finally {
      root.remove();
    }
  });

  test('keyDown with focus still on the button that disabled itself (WebKit): Tab wraps to the first control', function(assert) {
    assert.expect(2);
    var root = dialog();
    var save = byId('lost-save');
    save.disabled = true;
    Object.defineProperty(document, 'activeElement', { configurable: true, get: function() { return save; } });
    var event = tab();
    try {
      ModalDialog.proto().keyDown.call(context(root, null), event);
    } finally {
      delete document.activeElement;
    }
    try {
      assert.strictEqual(document.activeElement, byId('lost-close'), 'focus wraps to the first control');
      assert.true(event.prevented, 'the browser does not move focus out of the dialog');
    } finally {
      root.remove();
    }
  });

  // The document listeners themselves: focusin records the control, a mouse press resets it (the browser then Tabs
  // on from the click), and willDestroyElement removes both listeners.
  test('the document listeners follow focus and clicks, and are removed with the dialog', function(assert) {
    assert.expect(4);
    var root = dialog();
    var proto = ModalDialog.proto();
    var component = { element: root, isDestroyed: false, isDestroying: false, _super: function() {}, _tabFromBody: proto._tabFromBody };
    var pressTab = function() {
      var event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
      Object.defineProperty(event, 'keyCode', { get: function() { return 9; } });
      document.body.dispatchEvent(event);
      return event;
    };
    proto.didInsertElement.call(component);
    try {
      var save = byId('lost-save');
      save.focus();
      save.disabled = true;
      document.activeElement.blur();
      assert.true(pressTab().defaultPrevented, 'a Tab from the page body is caught');
      assert.strictEqual(document.activeElement, byId('lost-close'), 'focus wraps to the first control');
      save.disabled = false;
      save.focus();
      byId('lost-text').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      document.activeElement.blur();
      assert.false(pressTab().defaultPrevented, 'after a click on dialog text the browser keeps the Tab');
    } finally {
      proto.willDestroyElement.call(component);
    }
    try {
      byId('lost-save').focus();
      byId('lost-save').disabled = true;
      document.activeElement.blur();
      assert.false(pressTab().defaultPrevented, 'no listener is left after the dialog goes');
    } finally {
      root.remove();
    }
  });

  test('focus on a heading focused for reading: the browser keeps the Tab', function(assert) {
    assert.expect(2);
    var root = dialog();
    try {
      byId('lost-title').focus();
      var event = tab();
      ModalDialog.proto().keyDown.call(context(root, null), event);
      assert.strictEqual(document.activeElement, byId('lost-title'));
      assert.false(event.prevented);
    } finally {
      root.remove();
    }
  });
});
