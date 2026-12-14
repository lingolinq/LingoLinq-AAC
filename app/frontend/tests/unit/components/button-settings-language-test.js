import { module, test } from 'qunit';
import { setupTest } from '../../helpers';
import Button from 'frontend/utils/button';
import editManager from 'frontend/utils/edit_manager';
import contentGrabbers from 'frontend/utils/content_grabbers';
import Utils from 'frontend/utils/misc';
import EmberObject, { set } from '@ember/object';

/* Words typed on Button Settings' Language tab are kept until Save: the dialog keeps them in the button's
 * translations_hash, which the button's word list is rebuilt from (utils/button.js update_translations)
 * (docs/task-management/2026-12-12_language-tab-words.md). */
module('Unit | Component | button-settings Language tab', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    this.originals = { controller: editManager.controller, dialog_edit: editManager.dialog_edit, history: editManager.get('history'),
      future: editManager.get('future'), Button: editManager.Button, all_pages: Utils.all_pages,
      setup: contentGrabbers.setup, check_for_dropped_file: contentGrabbers.check_for_dropped_file, clear: contentGrabbers.clear };
    Utils.all_pages = () => ({ then: function() { return this; } });
    contentGrabbers.setup = () => {};
    contentGrabbers.check_for_dropped_file = () => {};
    contentGrabbers.clear = () => {}; // closing clears the picture and sound pickers, which these tests never set up
    this.tile = Button.create({ id: 4, label: 'dog' });
    this.tile.load_image = () => {};
    this.tile.load_sound = () => {};
    editManager.Button = Button;
    // The board's saved words, as one object for the whole test, so a write into them would show.
    this.saved = { en: { label: 'dog' }, es: { label: 'perro' } };
    // contextualized_buttons: what editManager.find_button relabels from when the dialog changes the label (none here).
    this.board = EmberObject.create({ id: '1_1', locale: 'en', buttons: [{ id: 4, label: 'dog' }], contextualized_buttons: () => [],
      translations_for_button: () => Object.assign({}, this.saved) });
    editManager.controller = EmberObject.create({ ordered_buttons: [[this.tile]], model: this.board });
    editManager.setProperties({ history: [], future: [] });
    // One dialog visit, as the app opens it: a new component given the button and its board.
    this.visit = () => {
      if(this.component) { this.component.destroy(); }
      this.component = this.owner.factoryFor('component:button-settings').create();
      this.component._symbol_for_new_label = () => {};
      this.component.set('model', { button: this.tile, board: this.board });
      const component = this.component;
      const original_set = component.set;
      component.set = function(key) {
        if(key === 'state') { throw new Error('past the words'); } // the next thing opening does is pick the tab
        return original_set.apply(this, arguments);
      };
      try { component.didInsertElement(); } catch(e) { if(!/past the words/.test(e.message)) { throw e; } }
      component.set = original_set;
    };
    this.close = async () => { this.component.willDestroyElement(); await Promise.resolve(); };
    this.entry = (code) => (this.tile.get('translations') || []).find((entry) => entry.code === code);
    // What the Language tab's label or speech input does (components/button-settings.hbs).
    this.type = (code, field, value) => this.component.get('languageWord')(this.entry(code), field)({ target: { value: value } });
  });

  hooks.afterEach(function() {
    if(this.component) { this.component.destroy(); this.component = null; }
    editManager.setProperties({ history: this.originals.history, future: this.originals.future });
    editManager.controller = this.originals.controller;
    editManager.dialog_edit = this.originals.dialog_edit;
    editManager.Button = this.originals.Button;
    Utils.all_pages = this.originals.all_pages;
    contentGrabbers.setup = this.originals.setup;
    contentGrabbers.check_for_dropped_file = this.originals.check_for_dropped_file;
    contentGrabbers.clear = this.originals.clear;
  });

  test('a typed word goes into the list and into the button\'s translations_hash', function(assert) {
    this.visit();
    this.type('es', 'label', 'lobo');
    assert.strictEqual(this.entry('es').label, 'lobo');
    assert.strictEqual(this.tile.get('translations_hash.es.label'), 'lobo');
    assert.strictEqual(this.saved.es.label, 'perro', 'the board\'s saved words are not written');
  });

  test('a typed word is kept when the dialog is opened again', async function(assert) {
    this.visit();
    this.type('es', 'label', 'lobo');
    await this.close();
    this.visit();
    assert.strictEqual(this.entry('es').label, 'lobo');
  });

  test('a typed word is kept when the label changes afterwards', function(assert) {
    this.visit();
    this.type('es', 'label', 'lobo');
    this.type('en', 'label', 'hound'); // the en word sets the label (utils/button.js update_settings_from_translations)
    assert.strictEqual(this.tile.get('label'), 'hound');
    assert.strictEqual(this.entry('es').label, 'lobo');
  });

  test('typed speech is kept too', function(assert) {
    this.visit();
    this.type('es', 'vocalization', 'el lobo');
    this.tile.set('label', 'hound');
    assert.strictEqual(this.entry('es').vocalization, 'el lobo');
  });

  test('a language with no saved word keeps following the label after a reopen', async function(assert) {
    this.saved = { en: { label: 'dog' }, es: {} };
    this.visit();
    this.tile.set('label', 'dgo');
    await this.close();
    this.visit();
    this.tile.set('label', 'dog');
    assert.strictEqual(this.entry('es').label, 'dog');
  });

  test('inflections and replacements typed for a language are kept when the dialog is opened again', async function(assert) {
    this.visit();
    // What the inflection boxes and the replacements box do; closing turns them into the entry's own values.
    set(this.entry('es'), 'inflections_hash', { n: 'lobos' });
    set(this.entry('es'), 'rules_string', 'mi=mis'); // the replacements box: "word=replacement" (edit_manager.js parse_rules)
    this.component._runClosing();
    const rules = this.entry('es').rules;
    assert.deepEqual(rules, [['mi', 'mis']]);
    assert.strictEqual(this.entry('es').inflections[1], 'lobos'); // n is slot 1 (button-settings.js _runClosing loc_hash)
    await this.close();
    this.visit();
    assert.strictEqual((this.entry('es').inflections || [])[1], 'lobos');
    assert.deepEqual(this.entry('es').rules, rules);
  });
});
