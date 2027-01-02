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
    // Eye tracking unavailable, so setup() does not start its 15-second wait for it.
    this.prior_load_failed = window.weblinger_load_failed;
    window.weblinger_load_failed = true;
    modalUtil.last_template = null;
    modalUtil._component_based_template = null;
    modalUtil.last_promise = null;
    modalUtil.last_any_template = null;
    this.owner.lookup('service:modal').set('currentTemplate', null);
    // The app does this at boot (services/app-state.js setup_controller); modal.open finds its service through it.
    modalUtil.setup(this.owner.lookup('route:application'));
  });
  hooks.afterEach(function() {
    window.weblinger_load_failed = this.prior_load_failed;
    this.owner.lookup('controller:user/preferences').teardownWeblingerListeners();
    modalUtil.last_promise = null;
    modalUtil.reset();
  });

  // turnOn: tick logging, which opens the dialog.
  async function openPage(context, prefs, turnOn = true) {
    var controller = context.owner.lookup('controller:user/preferences');
    var stored = Object.assign({ device: { voice: {} }, progress: {}, logging: false, geo_logging: false }, prefs);
    var model = EmberObject.create({
      id: '1_7',
      preferences: JSON.parse(JSON.stringify(stored)),
      // Left pending: the assertions are about what the save sends, not what follows it.
      save: function() {
        context.sent = JSON.parse(JSON.stringify(this.get('preferences')));
        return context.save_result || new Promise(function() {});
      }
    });
    model.rollbackAttributes = function() { };
    context.sent = null;
    controller.teardownWeblingerListeners();
    controller.set('model', model);
    controller.setup();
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
    if(turnOn) {
      controller.set('pending_preferences.logging', true);
      await settled();
    }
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
    assert.false(t.model.get('preferences.allow_log_reports'), 'the choice is on the page only');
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

  test('unticking only Share also saves the hidden public data set choice as off', async function(assert) {
    var t = await openPage(this, STORED_OFF);
    await tickEverythingAndClose();
    await click('#page-share');
    t.controller.send('savePreferences', true);
    assert.false(this.sent.allow_log_reports);
    assert.false(this.sent.allow_log_publishing);
  });

  test('unticking Share after a failed save saves the opt-out', async function(assert) {
    var t = await openPage(this, STORED_OFF);
    await tickEverythingAndClose();
    this.save_result = Promise.reject({ error: 'offline' });
    t.controller.send('savePreferences', true);
    assert.true(this.sent.allow_log_reports, 'the first save sends the choice');
    await settled();
    assert.true(t.controller.get('status.error'), 'and fails');
    await click('#page-share');
    this.save_result = null;
    t.controller.send('savePreferences', true);
    assert.false(this.sent.allow_log_reports, 'the second save sends the opt-out');
    assert.false(this.sent.allow_log_publishing);
  });

  test("opening another person's page does not open the dialog or reset their sharing", async function(assert) {
    await openPage(this, STORED_OFF, false);
    var t = await openPage(this, { logging: true, allow_log_reports: true, allow_log_publishing: true }, false);
    assert.strictEqual(document.querySelector('[role="dialog"]'), null, 'nobody turned logging on');
    assert.dom('#page-share').isChecked();
    assert.true(t.controller.get('pending_preferences.allow_log_publishing'));
  });

  test('the dialog still opens on the second page visited', async function(assert) {
    await openPage(this, STORED_OFF, false);
    await openPage(this, STORED_OFF);
    assert.ok(document.querySelector('[role="dialog"]'));
  });

  // Ticks Share, fails the save, and unticks Share again.
  async function failThenUntick(context) {
    var t = await openPage(context, Object.assign({ logging: true }, STORED_OFF), false);
    await click('#page-share');
    context.save_result = Promise.reject({ error: 'offline' });
    t.controller.send('savePreferences');
    await settled();
    if(!context.sent.allow_log_reports) { throw new Error('the failed save did not send the choice'); }
    await click('#page-share');
    context.save_result = null;
    context.sent = null;
    return t;
  }
  function leaveByLink(context, controller) {
    var route = context.owner.lookup('route:user/preferences');
    route.set('controller', controller);
    route.actions.willTransition.call(route, {});
  }

  test('leaving by a link after a failed save sends the opt-out', async function(assert) {
    var t = await failThenUntick(this);
    leaveByLink(this, t.controller);
    assert.ok(this.sent, 'leaving saves');
    assert.false(this.sent.allow_log_reports);
  });

  // An account with a logging PIN can match its load copy again here, so only the failed save says there is more to send.
  test('leaving after a failed save sends the opt-out even if the page is back to its values at load', async function(assert) {
    var t = await failThenUntick(this);
    t.controller.set('original_preferences', JSON.parse(JSON.stringify(t.controller.get('pending_preferences'))));
    leaveByLink(this, t.controller);
    assert.ok(this.sent, 'leaving saves');
    assert.false(this.sent.allow_log_reports);
  });

  test('leaving by a link with nothing changed does not save', async function(assert) {
    var t = await openPage(this, STORED_OFF, false);
    // The page fills in some device defaults as it opens; count those as loaded.
    t.controller.set('original_preferences', JSON.parse(JSON.stringify(t.controller.get('pending_preferences'))));
    leaveByLink(this, t.controller);
    assert.strictEqual(this.sent, null);
  });

  test('Cancel after a failed save takes the choices back off the account', async function(assert) {
    var t = await openPage(this, Object.assign({ logging: true }, STORED_OFF), false);
    await click('#page-share');
    t.controller.set('pending_preferences.device.long_token', true);
    this.save_result = Promise.reject({ error: 'offline' });
    t.controller.send('savePreferences');
    await settled();
    assert.true(t.model.get('preferences.allow_log_reports'), 'the failed save left it on the record');
    t.controller.set('router', { transitionTo: function() { } });
    t.controller.send('cancelSave');
    assert.false(t.model.get('preferences.allow_log_reports'));
    assert.notOk(t.model.get('preferences.device.long_token'));
    assert.notOk(t.model.get('preferences.device.long_token_chosen_at'), 'no trust answer is left to send');
  });

  test('a device setting undone after a failed save is saved as undone', async function(assert) {
    var t = await openPage(this, { device: { voice: {}, long_token: false, scanning: false } }, false);
    t.controller.set('pending_preferences.device.long_token', true);
    t.controller.set('pending_preferences.device.scanning', true);
    this.save_result = Promise.reject({ error: 'offline' });
    t.controller.send('savePreferences');
    await settled();
    assert.true(this.sent.device.long_token);
    t.controller.set('pending_preferences.device.long_token', false);
    t.controller.set('pending_preferences.device.scanning', false);
    this.save_result = null;
    t.controller.send('savePreferences');
    assert.false(this.sent.device.long_token);
    assert.false(this.sent.device.scanning);
  });

  test('closing with Escape keeps the choices ticked in the dialog', async function(assert) {
    var t = await openPage(this, STORED_OFF);
    await click(dialogBoxes()[0]);
    modalUtil.close(false); // what Escape calls: it rejects the dialog's promise
    await settled();
    assert.dom('#page-share').isChecked();
    t.controller.send('savePreferences', true);
    assert.true(this.sent.allow_log_reports);
  });

  test('opened from another page, the dialog saves the account once with the final choices', async function(assert) {
    var sent = [];
    var user = EmberObject.create({
      preferences: { geo_logging: false },
      save: function() { sent.push(JSON.parse(JSON.stringify(this.get('preferences')))); return Promise.resolve(this); }
    });
    await render(hbs`<ModalContainer />`);
    modalUtil.open('enable-logging', { save: true, user: user });
    await settled();
    await click(dialogBoxes()[0]);
    await click(dialogBoxes()[1]);
    await click(dialogBoxes()[0]);
    await closeDialog();
    assert.strictEqual(sent.length, 1);
    assert.false(sent[0].allow_log_reports);
    assert.false(sent[0].allow_log_publishing, 'public data set is off when sharing is off');
  });
});
