import RSVP from 'rsvp';
import EmberObject from '@ember/object';
import Service from '@ember/service';
import { module, test } from 'qunit';
import { setupTest } from '../../helpers';
import modal from 'frontend/utils/modal';

/* "TRANSLATE A COPY" WHEN THE COPY DIALOG IS CLOSED WITH ESCAPE. The copy dialog (copying-board) closes with no
 * value, so Escape now rejects with {reason: 'force close'} (#1384). Nothing failed: a copy not yet started is
 * cancelled, and one already running carries on and reports itself (copying-board), so no error is shown here and
 * the button is ready again. A real failure still shows. */
module('Unit | Component | translation-select copy Escape', function(hooks) {
  setupTest(hooks);

  // init takes its model from the modal service's settings when there are any (translation-select.js init), so
  // the test gives it a modal service with none, and records any guard flash so a setup fault is visible.
  function run(owner, rejection) {
    var errors = [];
    var flashes = [];
    var origError = modal.error;
    var origFlash = modal.flash;
    modal.error = function(err) { errors.push(err); };
    modal.flash = function(text) { flashes.push(text); };
    owner.unregister('service:modal');
    owner.register('service:modal', Service.extend({
      getSettingsFor: function() { return null; },
      close: function() {}
    }));
    var board = EmberObject.create({ id: '1_5', key: 'example/source', locale: 'en' });
    var comp = owner.factoryFor('component:translation-select').create({
      model: { board: board },
      appState: EmberObject.create({
        currentUser: EmberObject.create({ id: 'self' }),
        controller: { copy_board: function() { return RSVP.reject(rejection); } }
      })
    });
    comp.set('translate_locale', 'es');
    return { comp: comp, errors: errors, flashes: flashes, restore: function() { modal.error = origError; modal.flash = origFlash; if (!comp.isDestroyed) { comp.destroy(); } } };
  }

  test('Escape on the copy dialog is a cancel, not an error', async function(assert) {
    assert.expect(3);
    var r = run(this.owner, { reason: 'force close' });
    try {
      r.comp.send('translate_copy');
      await RSVP.resolve();
      await new RSVP.Promise(function(resolve) { setTimeout(resolve, 0); });
      assert.deepEqual(r.flashes, [], 'the copy was reached (no guard stopped it)');
      assert.deepEqual(r.errors, [], 'no error toast for a cancel');
      assert.strictEqual(r.comp.get('copy_status'), null, 'the copy button is ready again');
    } finally { r.restore(); }
  });

  test('a real copy failure still shows its error', async function(assert) {
    assert.expect(3);
    var r = run(this.owner, 'Copy failed for a reason');
    try {
      r.comp.send('translate_copy');
      await RSVP.resolve();
      await new RSVP.Promise(function(resolve) { setTimeout(resolve, 0); });
      assert.deepEqual(r.flashes, [], 'the copy was reached (no guard stopped it)');
      assert.deepEqual(r.errors, ['Copy failed for a reason']);
      assert.true(!!r.comp.get('copy_status.error'));
    } finally { r.restore(); }
  });
});
