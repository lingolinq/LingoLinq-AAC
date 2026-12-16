import { module, test } from 'qunit';
import Service from '@ember/service';
import RSVP from 'rsvp';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, click, fillIn, settled, waitUntil } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';
import modal from 'frontend/utils/modal';
import i18n from 'frontend/utils/i18n';

// KAN-258 staging test: after Send, the drawer jumped so the Send button was only partly in view, then
// closed with nothing in the drawer saying the feedback was sent.
module('Integration | Component | beta feedback form sending', function(hooks) {
  setupRenderingTest(hooks);

  hooks.beforeEach(function() {
    this.owner.register('service:app-state', Service.extend({ sessionUser: null }));
    this.owner.register('service:router', Service.extend({}));
    this.owner.register('service:persistence', Service.extend({}));
    var context = this;
    context.sent = [];
    context.messages = [];
    this.owner.lookup('service:persistence').ajax = function(url, opts) {
      context.sent.push(url);
      if (opts && typeof opts.data === 'string') { context.messages.push(JSON.parse(opts.data).message); }
      return RSVP.resolve({});
    };
    stub(modal, 'success', function() { });
    stub(modal, 'error', function() { });
  });

  hooks.afterEach(function() {
    restoreStubs();
  });

  var labels = {
    send: function() { return i18n.t('beta_feedback_submit', "Send beta feedback"); },
    uploading: function() { return i18n.t('beta_feedback_recording_uploading', "Uploading recording..."); },
    sending: function() { return i18n.t('sending', "Sending..."); },
    sent: function() { return i18n.t('beta_feedback_sent_button', "Sent. Thank you!"); }
  };

  function sendButton(element) {
    return element.querySelector('[data-test-send-button]');
  }

  // What the button says: the label that is showing. The others are kept in the button, hidden, to hold its width.
  function sendLabel(element) {
    var current = sendButton(element).querySelector('.la-beta-feedback__send-label--current');
    return current ? current.textContent.trim() : sendButton(element).textContent.trim();
  }

  // The drawer panel is a scroll box (.beta-feedback-drawer__panel, overflow-y: auto); the person is
  // scrolled down to Send when they click it.
  function offsetInScroller(element) {
    var scroller = element.querySelector('#scroller');
    return sendButton(element).getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  }

  test('starting the recording upload does not move the Send button', async function(assert) {
    var recording = this.owner.lookup('service:beta-feedback-recording');
    recording.setProperties({ recordingBlob: new Blob(['clip'], { type: 'video/webm' }), recordingSize: 4 });
    await render(hbs`<div id="scroller" style="height: 300px; overflow-y: auto;"><BetaFeedbackForm @isDrawer={{true}} /></div>`);
    assert.ok(this.element.querySelector('.la-beta-feedback__recording-actions'), 'the recording section is shown');
    var scroller = this.element.querySelector('#scroller');
    scroller.scrollTop = scroller.scrollHeight;
    var before = offsetInScroller(this.element);

    recording.set('recordingUploading', true); // what uploadRecordingIfNeeded does once Send is clicked
    await settled();

    assert.strictEqual(offsetInScroller(this.element), before, 'the Send button stays where it was clicked');
    assert.strictEqual(sendLabel(this.element), labels.uploading(), 'the button says what is happening');
    var status = this.element.querySelector('[aria-live="polite"].sr-only');
    assert.ok(status, 'a live region announces the upload');
    assert.strictEqual(status.textContent.trim(), labels.uploading(), 'so screen readers still hear it');
  });

  // The drawer's action row wraps (.la-contact-form__actions, flex-wrap). A label that changes the button's width
  // moved Send onto its own line, or back up beside Hide, at some screen widths (390 px phones among them).
  test('the Send button keeps its width whatever it says', async function(assert) {
    var recording = this.owner.lookup('service:beta-feedback-recording');
    this.set('noop', function() { });
    await render(hbs`<div class="beta-feedback-drawer"><BetaFeedbackForm @isDrawer={{true}} @onCancel={{this.noop}} /></div>`);
    var width = function(element) { return sendButton(element).getBoundingClientRect().width; };
    var idle = width(this.element);
    assert.strictEqual(sendLabel(this.element), labels.send());

    recording.set('recordingUploading', true);
    await settled();
    assert.strictEqual(sendLabel(this.element), labels.uploading());
    assert.strictEqual(width(this.element), idle, 'uploading');

    recording.set('recordingUploading', false);
    await render(hbs`<div class="beta-feedback-drawer"><BetaFeedbackForm @isDrawer={{true}} @onCancel={{this.noop}} @disabled={{true}} /></div>`);
    assert.strictEqual(sendLabel(this.element), labels.sending());
    assert.strictEqual(width(this.element), idle, 'sending');

    await render(hbs`<div class="beta-feedback-drawer"><BetaFeedbackForm @isDrawer={{true}} @onCancel={{this.noop}} @sentConfirmation={{true}} /></div>`);
    assert.strictEqual(sendLabel(this.element), labels.sent());
    assert.strictEqual(width(this.element), idle, 'sent');
  });

  test('a successful send says so in the drawer before it closes', async function(assert) {
    var closed = 0;
    this.set('onSubmitSuccess', function() { closed++; });
    var recording = this.owner.lookup('service:beta-feedback-recording');
    var clip = new Blob(['clip'], { type: 'video/webm' });
    recording.setProperties({ recordingBlob: clip, recordingUrl: window.URL.createObjectURL(clip), recordingUploadId: '9', recordingUploadToken: 'tok', recordingConsent: true });
    await render(hbs`<div id="scroller" style="height: 300px; overflow-y: auto;"><BetaFeedbackForm @isDrawer={{true}} @reaction="great" @general_feedback="This is long enough to send." @sentConfirmationMs={{300}} @onSubmitSuccess={{this.onSubmitSuccess}} /></div>`);
    var scroller = this.element.querySelector('#scroller');
    scroller.scrollTop = scroller.scrollHeight;
    var element = this.element;

    // click() settles only once the drawer has closed (the form's test waiter), so look while it is pending.
    var clicking = click(sendButton(element));
    await waitUntil(function() { return sendLabel(element) === labels.sent(); }, { timeout: 2000 });

    assert.deepEqual(this.sent, ['/api/v1/messages'], 'the feedback was sent');
    assert.strictEqual(closed, 0, 'the drawer is still open');
    assert.true(sendButton(this.element).disabled, 'it cannot be sent twice');
    var box = scroller.getBoundingClientRect(), button = sendButton(this.element).getBoundingClientRect();
    assert.true(button.top >= box.top, 'the button top is in view once the sent clip leaves the form above it');
    assert.true(button.bottom <= box.bottom, 'and so is its bottom');

    await clicking;
    assert.strictEqual(closed, 1, 'then the drawer closes');
    assert.strictEqual(sendLabel(this.element), labels.send(), 'ready for the next feedback when it opens again');
    assert.false(sendButton(this.element).disabled);
  });

  // The drawer is hidden, not destroyed, so a close still pending when it was closed some other way (Hide, the
  // chevron, the drawer tab: each just clears the open flag) shut it again once it was reopened.
  test('closing the drawer while it says Sent ends the confirmation', async function(assert) {
    var closed = 0;
    this.set('open', true);
    this.set('onSubmitSuccess', function() { closed++; });
    await render(hbs`<BetaFeedbackPanel @isDrawer={{true}} @isOpen={{this.open}} @onSubmitSuccess={{this.onSubmitSuccess}} />`);
    var element = this.element;
    var context = this;
    await click('.la-beta-feedback__reaction-btn--green'); // "Great"
    await fillIn('#beta_general', 'This is long enough to send.');
    var clicking = click(sendButton(element));
    await waitUntil(function() { return sendLabel(element) === labels.sent(); }, { timeout: 2000 });
    context.set('open', false); // what Hide, the chevron and the drawer tab all do (controllers/application.js)
    await clicking; // settles once no close is pending: at once with the fix, after the 1.5 s timer without it

    assert.strictEqual(closed, 0, 'nothing closes the drawer again later');
    context.set('open', true);
    await settled();
    assert.strictEqual(sendLabel(element), labels.send(), 'the reopened form is ready to send');
    assert.false(sendButton(element).disabled);
  });

  test('a send that finishes after the drawer was closed does not shut it once reopened', async function(assert) {
    var context = this;
    var answer = RSVP.defer();
    this.owner.lookup('service:persistence').ajax = function() { return answer.promise; };
    this.set('open', true);
    this.set('onSubmitSuccess', function() { context.set('open', false); }); // as the drawer's caller does
    await render(hbs`<BetaFeedbackPanel @isDrawer={{true}} @isOpen={{this.open}} @onSubmitSuccess={{this.onSubmitSuccess}} />`);
    var element = this.element;
    await click('.la-beta-feedback__reaction-btn--green'); // "Great"
    await fillIn('#beta_general', 'This is long enough to send.');
    var clicking = click(sendButton(element));
    await waitUntil(function() { return sendLabel(element) === labels.sending(); }, { timeout: 2000 });
    context.set('open', false); // closed while it still says Sending (Hide is not disabled then)
    answer.resolve({});
    await waitUntil(function() { return sendLabel(element) !== labels.sending(); }, { timeout: 2000 });
    context.set('open', true); // reopened straight after the send finished
    await clicking; // settles once no close is pending: at once with the fix, after the 1.5 s timer without it

    assert.true(context.get('open'), 'the reopened drawer stays open');
    assert.strictEqual(sendLabel(element), labels.send(), 'the reopened form is ready to send');
  });

  // Dev check of #1541 (2026-12-13): after a send the form cleared general_feedback and workflow_context, but
  // the boxes were filled by their text content, which sets only the starting value, so the reopened drawer
  // still showed what had been sent.
  test('the text boxes are empty when the drawer is opened after a send', async function(assert) {
    var context = this;
    this.set('open', true);
    this.set('onSubmitSuccess', function() { context.set('open', false); }); // as the drawer's caller does
    await render(hbs`<BetaFeedbackPanel @isDrawer={{true}} @isOpen={{this.open}} @onSubmitSuccess={{this.onSubmitSuccess}} />`);
    await click('.la-beta-feedback__reaction-btn--green'); // "Great"
    // The second box first: a second box bound to the main box's text would then show the main text (adversarial review).
    await fillIn('#beta_workflow_context', 'Trying Speak Mode.');
    await fillIn('#beta_general', 'This is long enough to send.');
    assert.strictEqual(this.element.querySelector('#beta_workflow_context').value, 'Trying Speak Mode.', 'each box shows its own text');
    await click(sendButton(this.element));
    assert.deepEqual(this.sent, ['/api/v1/messages'], 'the feedback was sent');
    assert.strictEqual(this.messages[0].general_feedback, 'This is long enough to send.', 'with the main box text');
    assert.strictEqual(this.messages[0].workflow_context, 'Trying Speak Mode.', 'and the "What were you trying to do?" text');
    assert.false(context.get('open'), 'the drawer closed');

    context.set('open', true);
    await settled();
    assert.strictEqual(this.element.querySelector('#beta_general').value, '', 'the main box is empty');
    assert.strictEqual(this.element.querySelector('#beta_workflow_context').value, '', 'the "What were you trying to do?" box is empty');
  });

  // Clearing the boxes after a send now reaches the screen, so text typed while the send was running would be erased
  // without being sent. The boxes are read-only while it runs.
  test('the text boxes cannot be typed in while the feedback is sending', async function(assert) {
    var answer = RSVP.defer();
    this.owner.lookup('service:persistence').ajax = function() { return answer.promise; };
    await render(hbs`<BetaFeedbackForm @isDrawer={{true}} />`);
    var element = this.element;
    await click('.la-beta-feedback__reaction-btn--green'); // "Great"
    await fillIn('#beta_general', 'This is long enough to send.');
    var clicking = click(sendButton(element));
    await waitUntil(function() { return sendLabel(element) === labels.sending(); }, { timeout: 2000 });
    assert.true(element.querySelector('#beta_general').readOnly, 'the main box is read-only');
    assert.true(element.querySelector('#beta_workflow_context').readOnly, 'so is the "What were you trying to do?" box');
    answer.resolve({});
    await clicking;
    assert.false(element.querySelector('#beta_general').readOnly, 'they can be typed in again after the send');
    assert.false(element.querySelector('#beta_workflow_context').readOnly);
  });

  // A failed send keeps the text and unlocks the boxes, so the person can change it and send again (review of #1566).
  test('the text boxes keep the text and can be typed in after a failed send', async function(assert) {
    var answer = RSVP.defer();
    this.owner.lookup('service:persistence').ajax = function() { return answer.promise; };
    await render(hbs`<BetaFeedbackForm @isDrawer={{true}} />`);
    var element = this.element;
    await click('.la-beta-feedback__reaction-btn--green'); // "Great"
    await fillIn('#beta_general', 'This is long enough to send.');
    await fillIn('#beta_workflow_context', 'Trying Speak Mode.');
    var clicking = click(sendButton(element));
    await waitUntil(function() { return sendLabel(element) === labels.sending(); }, { timeout: 2000 });
    answer.reject({ error: 'test failure' });
    await clicking;
    await waitUntil(function() { return sendLabel(element) === labels.send(); }, { timeout: 2000 });
    assert.false(element.querySelector('#beta_general').readOnly, 'the main box can be typed in again');
    assert.false(element.querySelector('#beta_workflow_context').readOnly, 'so can the "What were you trying to do?" box');
    assert.strictEqual(element.querySelector('#beta_general').value, 'This is long enough to send.', 'the main box keeps its text');
    assert.strictEqual(element.querySelector('#beta_workflow_context').value, 'Trying Speak Mode.', 'the second box keeps its text');
  });
});
