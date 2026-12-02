import { module, test } from 'qunit';
import { setupTest } from '../../helpers';
import Button from 'frontend/utils/button';
import editManager from 'frontend/utils/edit_manager';
import Utils from 'frontend/utils/misc';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import contentGrabbers from 'frontend/utils/content_grabbers';
import { begin_pending_media, reset_pending_media } from 'frontend/utils/pending_media';

/* #1399 section 5. A label typed in Button Settings on a button with no picture never got the
 * automatic symbol: `labelChanged` only calls editManager.change_button, and nothing called
 * editManager.lucky_symbol. It now starts as the dialog closes (willDestroyElement, one frame later),
 * only when the label changed while the dialog was open. lucky_symbol itself skips buttons with a picture, so
 * that rule is not repeated here. */
module('Unit | Component | button-settings automatic symbol', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    // The upload registry is a module singleton; nothing from another test may count here.
    reset_pending_media();
    this.looked_up = [];
    this.originals = { lucky_symbol: editManager.lucky_symbol, change_button: editManager.change_button, all_pages: Utils.all_pages,
      controller: editManager.controller, get_app_state: editManager.get_app_state, find_button: editManager.find_button };
    editManager.lucky_symbol = (id) => { this.looked_up.push(id); };
    editManager.change_button = () => {};
    // The board in edit mode, as board-detail or board/index sets it up (editManager.setup).
    this.board = EmberObject.create({ id: '1_1' });
    this.editMode = true;
    editManager.controller = EmberObject.create({ model: this.board });
    editManager.get_app_state = () => ({ get: (key) => (key === 'edit_mode' ? this.editMode : null) });
    this.boardButton = EmberObject.create({ id: '7' });
    editManager.find_button = () => this.boardButton;
    // Same guard as button-settings-action-switch-test.js: no async integrations fetch may outlive the test.
    Utils.all_pages = () => ({ then: function() { return this; } });
    this.component = this.owner.factoryFor('component:button-settings').create();
    this.component._runClosing = () => {};
  });

  hooks.afterEach(function() {
    editManager.lucky_symbol = this.originals.lucky_symbol;
    editManager.change_button = this.originals.change_button;
    editManager.controller = this.originals.controller;
    editManager.get_app_state = this.originals.get_app_state;
    editManager.find_button = this.originals.find_button;
    Utils.all_pages = this.originals.all_pages;
    if(this.component) { this.component.destroy(); this.component = null; }
    reset_pending_media();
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

  /* Adversarial review of 949d03352: closing saves a picture the person picked (pending_image while it
   * saves), and Back closes the dialog and then leaves edit mode, which would queue the lookup for
   * whichever board is edited next (edit_manager.js lucky_symbol / edit_mode_triggers). */
  test('no lookup while a picture the person picked is still saving', async function(assert) {
    var btn = open(this.component, '');
    btn.set('label', 'kite');
    // A real person-picked upload on this board's button (rewritten from a bare flag with Traci's approval,
    // 2026-12-01: nothing in the app raises the flag without an upload record behind it).
    begin_pending_media(EmberObject.create({ id: '7', board: this.board }), 'pending_image', 'user');
    this.component.willDestroyElement();
    await nextFrame();
    assert.deepEqual(this.looked_up, []);
  });

  test('no lookup once edit mode has ended by the next frame', async function(assert) {
    var btn = open(this.component, '');
    btn.set('label', 'kite');
    this.component.willDestroyElement();
    this.editMode = false;
    await nextFrame();
    assert.deepEqual(this.looked_up, []);
  });

  test('no lookup once another board is being edited', async function(assert) {
    var btn = open(this.component, '');
    btn.set('label', 'kite');
    this.component.willDestroyElement();
    editManager.controller.set('model', EmberObject.create({ id: '1_2' }));
    await nextFrame();
    assert.deepEqual(this.looked_up, []);
  });

  /* Second adversarial review (2026-12-01): the guard keys on WHO started the picture. An automatic
   * lookup still running (it raises the same flag) must not block a rename's lookup, and only a
   * person-picked picture for this id on this board counts (utils/pending_media.js person_picture_pending). */
  function rename(test) {
    var btn = open(test.component, 'cup');
    btn.set('label', 'cups');
    return btn;
  }

  test('a rename made while the old word\'s automatic lookup is still running gets its own lookup', async function(assert) {
    var btn = rename(this);
    begin_pending_media(btn, 'pending_image', 'auto');
    this.component.willDestroyElement();
    await nextFrame();
    assert.deepEqual(this.looked_up, ['7']);
  });

  test('a dropped picture still saving (its placeholder has no board) blocks the lookup', async function(assert) {
    rename(this);
    begin_pending_media({ id: '7' }, 'pending_image', 'user');
    this.component.willDestroyElement();
    await nextFrame();
    assert.deepEqual(this.looked_up, []);
  });

  test('an id given as a number matches the string id of a saving picture', async function(assert) {
    var btn = Button.create({ id: 7, label: '' });
    this.component.set('model', btn);
    this.component.set('label_at_open', '');
    btn.set('label', 'kite');
    begin_pending_media({ id: '7' }, 'pending_image', 'user');
    this.component.willDestroyElement();
    await nextFrame();
    assert.deepEqual(this.looked_up, []);
  });

  test('a picture saving for another button does not block this one', async function(assert) {
    rename(this);
    begin_pending_media(EmberObject.create({ id: '8', board: this.board }), 'pending_image', 'user');
    this.component.willDestroyElement();
    await nextFrame();
    assert.deepEqual(this.looked_up, ['7']);
  });

  test('a sound still saving does not block the picture lookup', async function(assert) {
    rename(this);
    begin_pending_media(EmberObject.create({ id: '7', board: this.board }), 'pending_sound', 'user');
    this.component.willDestroyElement();
    await nextFrame();
    assert.deepEqual(this.looked_up, ['7']);
  });

  test('a picture saving for the same id on another board does not block this board\'s lookup', async function(assert) {
    rename(this);
    begin_pending_media(EmberObject.create({ id: '7', board: EmberObject.create({ id: '1_2' }) }), 'pending_image', 'user');
    this.component.willDestroyElement();
    await nextFrame();
    assert.deepEqual(this.looked_up, ['7']);
  });

  test('no lookup once another page\'s editor has taken over', async function(assert) {
    rename(this);
    this.component.willDestroyElement();
    editManager.controller = EmberObject.create({ model: this.board });
    await nextFrame();
    assert.deepEqual(this.looked_up, []);
  });

  /* The opening snapshot itself, through the REAL didInsertElement with the options every opener passes
   * ({button, board}). The signed-in user is handed in as appState (the lessonpix integration lookup and
   * the preferred symbol library read it); the content grabbers didInsertElement links are unlinked after. */
  test('opening records the label: an untouched close never searches, a rename after opening does', async function(assert) {
    assert.expect(2);
    var component = this.owner.factoryFor('component:button-settings').create({
      appState: EmberObject.create({ currentUser: EmberObject.create({ find_integration: () => RSVP.reject({}), preferred_symbol_library: () => 'opensymbols' }) })
    });
    component._runClosing = () => {};
    try {
      var board = EmberObject.create({ locale: 'en', translations_for_button: () => null });
      var btn = Button.create({ id: '7', label: 'cup' });
      btn.load_image = () => null;
      btn.load_sound = () => null;
      component.set('model', { button: btn, board: board });
      component.didInsertElement();
      component.willDestroyElement();
      await nextFrame();
      assert.deepEqual(this.looked_up, [], 'untouched');
      btn.set('label', 'hat');
      component.willDestroyElement();
      await nextFrame();
      assert.deepEqual(this.looked_up, ['7'], 'renamed after opening');
    } finally {
      contentGrabbers.unlink();
      component.destroy();
    }
  });
});
