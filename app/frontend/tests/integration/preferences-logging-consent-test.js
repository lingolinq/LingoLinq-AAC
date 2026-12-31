import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import { render, settled, click } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import { setupRenderingTest } from 'frontend/tests/helpers';
import modalUtil from 'frontend/utils/modal';

/* Turning logging on from Preferences opens the "Logging is Enabled" dialog, which has its own sharing and location
   boxes. The dialog used to write them onto the account record while the page kept its own copy, and Save writes only
   what differs from the page's copy at load. So a choice ticked in the dialog and unticked on the page was never
   written, and the account stayed opted in. The real dialog, page controller and save code run here. */
module('Integration | Preferences logging consent', function(hooks) {
  setupRenderingTest(hooks);

  hooks.beforeEach(function() {
    modalUtil.last_template = null;
    modalUtil._component_based_template = null;
    modalUtil.last_promise = null;
    modalUtil.last_any_template = null;
    this.owner.lookup('service:modal').set('currentTemplate', null);
    // The app does this at boot (services/app-state.js setup_controller); modal.open finds its service through it.
    modalUtil.setup(this.owner.lookup('route:application'));
  });
  hooks.afterEach(function() {
    modalUtil.last_promise = null;
    modalUtil.reset();
  });

  async function openPage(context, prefs) {
    var controller = context.owner.lookup('controller:user/preferences');
    var stored = Object.assign({ device: { voice: {} }, progress: {}, logging: false, geo_logging: false }, prefs);
    var model = EmberObject.create({
      id: '1_7',
      preferences: JSON.parse(JSON.stringify(stored)),
      // Left pending: the assertions are about what the save sends, not what follows it.
      save: function() {
        context.sent = JSON.parse(JSON.stringify(this.get('preferences')));
        return new Promise(function() {});
      }
    });
    context.sent = null;
    controller.setProperties({
      model: model,
      original_preferences: JSON.parse(JSON.stringify(stored)),
      pending_preferences: JSON.parse(JSON.stringify(stored)),
      logging_set: false
    });
    context.set('page', controller);
    // The same boxes as templates/user/preferences.hbs, on the same page as the dialog.
    await render(hbs`
      <input type="checkbox" id="page-share" aria-label="Share" checked={{this.page.pending_preferences.allow_log_reports}}
        {{on "change" (set-field this.page "pending_preferences.allow_log_reports" "checkbox")}} />
      {{#if this.page.pending_preferences.allow_log_reports}}
        <input type="checkbox" id="page-publish" aria-label="Publish" checked={{this.page.pending_preferences.allow_log_publishing}}
          {{on "change" (set-field this.page "pending_preferences.allow_log_publishing" "checkbox")}} />
      {{/if}}
      <input type="checkbox" id="page-geo" aria-label="Location" checked={{this.page.pending_preferences.geo_logging}}
        {{on "change" (set-field this.page "pending_preferences.geo_logging" "checkbox")}} />
      <ModalContainer />`);
    controller.set('pending_preferences.logging', true);
    await settled();
    return { controller: controller, model: model };
  }

  // The dialog's boxes in order: share, publish (only once share is ticked), location.
  function dialogBoxes() {
    return Array.from(document.querySelectorAll('[role="dialog"] input[type="checkbox"]'));
  }
  async function closeDialog() {
    await click(document.querySelector('[role="dialog"] .md-modal-btn--cancel'));
  }
  async function tickEverythingAndClose() {
    await click(dialogBoxes()[0]);
    await click(dialogBoxes()[1]);
    await click(dialogBoxes()[2]);
    await closeDialog();
  }

  var STORED_OFF = { allow_log_reports: false, allow_log_publishing: false };

  test('unticking on the page after ticking in the dialog saves the opt-out', async function(assert) {
    var t = await openPage(this, STORED_OFF);
    await tickEverythingAndClose();
    assert.dom('#page-share').isChecked('the page shows what was ticked in the dialog');
    assert.dom('#page-publish').isChecked();
    assert.dom('#page-geo').isChecked();
    await click('#page-publish');
    await click('#page-share');
    await click('#page-geo');
    t.controller.send('savePreferences', true);
    assert.false(this.sent.allow_log_reports, 'sharing is saved as off');
    assert.false(this.sent.allow_log_publishing, 'publishing is saved as off');
    assert.false(this.sent.geo_logging, 'location is saved as off');
    assert.true(this.sent.logging, 'logging itself is still turned on');
  });

  test('choices ticked in the dialog and left alone are saved', async function(assert) {
    var t = await openPage(this, STORED_OFF);
    await tickEverythingAndClose();
    assert.dom('#page-share').isChecked('the page shows the choice that Save will send');
    t.controller.send('savePreferences', true);
    assert.true(this.sent.allow_log_reports);
    assert.true(this.sent.allow_log_publishing);
    assert.true(this.sent.geo_logging);
  });

  test('an account that never chose, and leaves the dialog alone, is saved as not sharing', async function(assert) {
    var t = await openPage(this, {});
    await closeDialog();
    t.controller.send('savePreferences', true);
    assert.false(this.sent.allow_log_reports);
    assert.false(this.sent.allow_log_publishing);
    assert.false(this.sent.geo_logging);
  });

  test('the dialog does not change the account before the page is saved', async function(assert) {
    var t = await openPage(this, STORED_OFF);
    await tickEverythingAndClose();
    assert.false(t.model.get('preferences.allow_log_reports'), 'leaving without saving keeps the stored choice');
    assert.false(t.model.get('preferences.allow_log_publishing'));
    assert.false(t.model.get('preferences.geo_logging'));
  });

  test('sharing ticked on the page after leaving it unticked in the dialog is saved', async function(assert) {
    var t = await openPage(this, { allow_log_reports: true, allow_log_publishing: false });
    await closeDialog();
    assert.dom('#page-share').isNotChecked('the page shows the choice left in the dialog');
    await click('#page-share');
    t.controller.send('savePreferences', true);
    assert.true(this.sent.allow_log_reports);
  });
});
