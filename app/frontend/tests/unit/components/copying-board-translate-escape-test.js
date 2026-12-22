import RSVP from 'rsvp';
import EmberObject from '@ember/object';
import Service from '@ember/service';
import { module, test } from 'qunit';
import { setupTest } from '../../helpers';
import editManager from 'frontend/utils/edit_manager';
import modal from 'frontend/utils/modal';
import i18n from 'frontend/utils/i18n';

/* ESCAPE ON THE TRANSLATE STEP OF A BOARD COPY. The translate dialog (button-set) closes with no value, and a
 * no-value close after Escape rejects (services/modal.js close, #1384). The copy already exists by then
 * (translation starts after copy_board resolves), so the user must be told the translation was canceled, not
 * shown the raw rejection object ("[object Object]") or "Copying the board failed". */
module('Unit | Component | copying-board translate step Escape', function(hooks) {
  setupTest(hooks);

  function poll(fn, ms) {
    var start = Date.now();
    return new RSVP.Promise(function(resolve) {
      (function tick() {
        if (fn() || Date.now() - start > ms) { resolve(); return; }
        setTimeout(tick, 20);
      })();
    });
  }

  test('Escape on the translate dialog says the translation was canceled', async function(assert) {
    assert.expect(2);
    var orig = { copy: editManager.copy_board, open: modal.open, error: modal.error, isOpen: modal.is_open, close: modal.close };
    var errors = [];
    var opened = [];
    var comp = null;
    var copiedBoard = EmberObject.create({ id: '1_99', key: 'example/copied', reload: function() { return RSVP.resolve(); } });
    editManager.copy_board = function() { return RSVP.resolve(copiedBoard); };
    // What a no-value close after Escape rejects with (services/modal.js _resolveCurrentPromise).
    modal.open = function(name) { opened.push(name); return RSVP.reject({ reason: 'force close' }); };
    modal.error = function(err) { errors.push(err); };
    modal.is_open = function() { return false; };
    modal.close = function() {};
    try {
      this.owner.unregister('service:modal');
      this.owner.register('service:modal', Service.extend({
        getSettingsFor: function() { return null; },
        isOpen: function() { return false; },
        close: function() {}
      }));
      var board = EmberObject.create({ id: '1_5', key: 'example/source', locale: 'en', load_button_set: function() { return RSVP.resolve(); } });
      comp = this.owner.factoryFor('component:copying-board').create({
        model: { action: 'keep_links', board: board, user: EmberObject.create({ id: 'self' }), symbol_library: 'original', translate_locale: 'es' }
      });
      await poll(function() { return errors.length > 0; }, 2000);
      assert.deepEqual(opened, ['button-set'], 'the translate dialog was opened after the copy');
      assert.deepEqual(errors, [i18n.t('translation_canceled', "Translation was canceled")], 'the user is told the translation was canceled');
    } finally {
      if (comp && !comp.isDestroyed) { comp.destroy(); }
      editManager.copy_board = orig.copy; modal.open = orig.open; modal.error = orig.error;
      modal.is_open = orig.isOpen; modal.close = orig.close;
    }
  });
});
