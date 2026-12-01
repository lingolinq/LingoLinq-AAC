import { module, test } from 'qunit';
import { setupTest } from '../../helpers';
import Button from 'frontend/utils/button';
import editManager from 'frontend/utils/edit_manager';
import Utils from 'frontend/utils/misc';

/* #1399 section 5. A label typed in Button Settings on a button with no picture never got the
 * automatic symbol: `labelChanged` only calls editManager.change_button, and nothing called
 * editManager.lucky_symbol. It now starts as the dialog closes (willDestroyElement, one frame later),
 * only when the label changed while the dialog was open. lucky_symbol itself skips buttons with a picture, so
 * that rule is not repeated here. */
module('Unit | Component | button-settings automatic symbol', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    this.looked_up = [];
    this.originals = { lucky_symbol: editManager.lucky_symbol, change_button: editManager.change_button, all_pages: Utils.all_pages };
    editManager.lucky_symbol = (id) => { this.looked_up.push(id); };
    editManager.change_button = () => {};
    // Same guard as button-settings-action-switch-test.js: no async integrations fetch may outlive the test.
    Utils.all_pages = () => ({ then: function() { return this; } });
    this.component = this.owner.factoryFor('component:button-settings').create();
    this.component._runClosing = () => {};
  });

  hooks.afterEach(function() {
    editManager.lucky_symbol = this.originals.lucky_symbol;
    editManager.change_button = this.originals.change_button;
    Utils.all_pages = this.originals.all_pages;
    if(this.component) { this.component.destroy(); this.component = null; }
  });

  var nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));

  function open(component, label) {
    var btn = Button.create({ id: '7', label: label });
    component.set('model', btn);
    component.set('label_at_open', label);
    return btn;
  }

  test('closing after typing a label on an empty button looks up its symbol', async function(assert) {
    var btn = open(this.component, '');
    btn.set('label', 'kite');
    this.component.willDestroyElement();
    await nextFrame();
    assert.deepEqual(this.looked_up, ['7']);
  });

  test('closing after renaming a button looks up the new word', async function(assert) {
    var btn = open(this.component, 'cup');
    btn.set('label', 'hat');
    this.component.willDestroyElement();
    await nextFrame();
    assert.deepEqual(this.looked_up, ['7'], 'lucky_symbol decides whether the old picture is replaced');
  });

  test('opening and closing without changing the label never searches', async function(assert) {
    open(this.component, 'cup');
    this.component.willDestroyElement();
    await nextFrame();
    assert.deepEqual(this.looked_up, []);
  });

  test('a label cleared to nothing does not search', async function(assert) {
    var btn = open(this.component, 'cup');
    btn.set('label', '');
    this.component.willDestroyElement();
    await nextFrame();
    assert.deepEqual(this.looked_up, []);
  });

  test('the lookup still starts when the closing work fails', async function(assert) {
    var btn = open(this.component, '');
    btn.set('label', 'kite');
    this.component._runClosing = () => { throw new Error('closing failed'); };
    assert.throws(() => this.component.willDestroyElement(), /closing failed/);
    await nextFrame();
    assert.deepEqual(this.looked_up, ['7']);
  });
});
