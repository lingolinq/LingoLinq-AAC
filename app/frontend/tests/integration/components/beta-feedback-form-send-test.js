import { module, test } from 'qunit';
import Service from '@ember/service';
import RSVP from 'rsvp';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, click, fillIn, settled, waitUntil, triggerEvent } from '@ember/test-helpers';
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

  // The recording panel shows while a clip is attached. Sending clears the clip; if the panel went with it, everything
  // above Send would collapse in the moment it says "Sent" (KAN-258: nothing moves as Send is clicked).
  test('the recording panel stays while it says Sent, and is closed when the drawer next opens', async function(assert) {
    var context = this;
    this.set('open', true);
    this.set('onSubmitSuccess', function() { context.set('open', false); }); // as the drawer's caller does
    var recording = this.owner.lookup('service:beta-feedback-recording');
    var clip = new Blob(['clip'], { type: 'video/webm' });
    recording.setProperties({ recordingBlob: clip, recordingUrl: window.URL.createObjectURL(clip), recordingUploadId: '9', recordingUploadToken: 'tok', recordingConsent: true });
    await render(hbs`<BetaFeedbackForm @isDrawer={{true}} @isOpen={{this.open}} @reaction="great" @sentConfirmationMs={{300}} @onSubmitSuccess={{this.onSubmitSuccess}} />`);
    var element = this.element;
    assert.dom('[data-test-recording-panel]').exists('shown while the clip is attached');

    var clicking = click(sendButton(element));
    await waitUntil(function() { return sendLabel(element) === labels.sent(); }, { timeout: 2000 });
    assert.dom('[data-test-recording-panel]').exists('still shown while it says Sent');
    await clicking;

    this.set('open', true);
    await settled();
    assert.dom('[data-test-recording-panel]').doesNotExist('closed when the drawer opens again');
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
    await fillIn('#beta_general', 'This is long enough to send.');
    await click(sendButton(this.element));
    assert.deepEqual(this.sent, ['/api/v1/messages'], 'the feedback was sent');
    assert.strictEqual(this.messages[0].general_feedback, 'This is long enough to send.', 'with the main box text');
    assert.false(context.get('open'), 'the drawer closed');

    context.set('open', true);
    await settled();
    assert.strictEqual(this.element.querySelector('#beta_general').value, '', 'the main box is empty');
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
    answer.resolve({});
    await clicking;
    assert.false(element.querySelector('#beta_general').readOnly, 'they can be typed in again after the send');
  });

  // A failed send keeps the text and unlocks the boxes, so the person can change it and send again (review of #1566).
  test('the text boxes keep the text and can be typed in after a failed send', async function(assert) {
    var answer = RSVP.defer();
    this.owner.lookup('service:persistence').ajax = function() { return answer.promise; };
    await render(hbs`<BetaFeedbackForm @isDrawer={{true}} />`);
    var element = this.element;
    await click('.la-beta-feedback__reaction-btn--green'); // "Great"
    await fillIn('#beta_general', 'This is long enough to send.');
    var clicking = click(sendButton(element));
    await waitUntil(function() { return sendLabel(element) === labels.sending(); }, { timeout: 2000 });
    answer.reject({ error: 'test failure' });
    await clicking;
    await waitUntil(function() { return sendLabel(element) === labels.send(); }, { timeout: 2000 });
    assert.false(element.querySelector('#beta_general').readOnly, 'the main box can be typed in again');
    assert.strictEqual(element.querySelector('#beta_general').value, 'This is long enough to send.', 'the main box keeps its text');
  });

  // Redesign (2026-12-21): no field is required. Any one piece of feedback is enough to send; a form with none is not sent.
  var emptyMessage = function() { return i18n.t('beta_feedback_validation_empty', "Add a few words, a face or a screenshot before sending."); };

  test('an empty form is not sent and says what to add', async function(assert) {
    await render(hbs`<BetaFeedbackForm @isDrawer={{true}} />`);
    await click(sendButton(this.element));

    assert.deepEqual(this.sent, [], 'nothing was sent');
    assert.dom('[data-test-validation-banner]').hasText(emptyMessage());
    assert.strictEqual(document.activeElement, this.element.querySelector('#beta_general'), 'the text box has focus');
  });

  test('the empty-form message goes away once something is added', async function(assert) {
    await render(hbs`<BetaFeedbackForm @isDrawer={{true}} />`);
    await click(sendButton(this.element));
    assert.dom('[data-test-validation-banner]').exists();

    await click('.la-beta-feedback__reaction-btn--yellow'); // "Okay"
    assert.dom('[data-test-validation-banner]').doesNotExist();
  });

  test('only a face is enough to send', async function(assert) {
    await render(hbs`<BetaFeedbackForm @isDrawer={{true}} />`);
    await click('.la-beta-feedback__reaction-btn--green'); // "Great"
    await click(sendButton(this.element));

    assert.deepEqual(this.sent, ['/api/v1/messages'], 'the feedback was sent');
    assert.strictEqual(this.messages[0].reaction, 'great');
    assert.strictEqual(this.messages[0].subject, i18n.t('beta_feedback_default_subject', "Beta feedback"), 'with the default subject');
    assert.strictEqual(this.messages[0].feedback_type, 'other', 'and the "other" area the server accepts');
  });

  test('a few characters of text are enough to send', async function(assert) {
    await render(hbs`<BetaFeedbackForm @isDrawer={{true}} />`);
    await fillIn('#beta_general', 'ok');
    await click(sendButton(this.element));

    assert.deepEqual(this.sent, ['/api/v1/messages'], 'the feedback was sent');
    assert.strictEqual(this.messages[0].general_feedback, 'ok');
    assert.strictEqual(this.messages[0].reaction, '', 'no face was needed');
    assert.false('workflow_context' in this.messages[0], 'the removed second box is not sent');
  });

  test('only the video-call checkbox is enough to send', async function(assert) {
    await render(hbs`<BetaFeedbackForm @isDrawer={{true}} />`);
    await click('#beta_request_meeting');
    await click(sendButton(this.element));

    assert.deepEqual(this.sent, ['/api/v1/messages'], 'the feedback was sent');
    assert.true(this.messages[0].request_virtual_meeting);
  });

  // The drawer's form stays in the page (hidden) on every page with a header, including /beta-feedback, so two forms and
  // two file inputs with the same id can be rendered at once. "Add screenshot" must open its own form's picker.
  test('Add screenshot opens the picker of its own form when two forms are rendered', async function(assert) {
    await render(hbs`<div id="first"><BetaFeedbackForm @isDrawer={{true}} /></div><div id="second"><BetaFeedbackForm /></div>`);
    var opened = [];
    ['first', 'second'].forEach(function(id) {
      var input = document.querySelector('#' + id + ' input[type=file]');
      input.addEventListener('click', function(event) { event.preventDefault(); opened.push(id); });
    });
    await click('#second [data-test-add-screenshot]');
    assert.deepEqual(opened, ['second'], 'the picker of the form whose button was clicked');
  });

  // While a clip or a recording holds the recording panel open, "Record screen" could not close it: a button that did nothing.
  test('Record screen is not offered while a clip holds the recording panel open', async function(assert) {
    var recording = this.owner.lookup('service:beta-feedback-recording');
    await render(hbs`<BetaFeedbackForm @isDrawer={{true}} />`);
    assert.dom('[data-test-record-screen]').exists('offered with no clip');
    assert.dom('[data-test-record-screen]').hasAttribute('aria-controls', 'beta_recording_panel');
    var clip = new Blob(['clip'], { type: 'video/webm' });
    recording.setProperties({ recordingBlob: clip, recordingUrl: window.URL.createObjectURL(clip), recordingSize: 4 });
    await settled();
    assert.dom('[data-test-recording-panel]').exists('the panel shows for the clip');
    assert.dom('[data-test-record-screen]').doesNotExist('and Record screen is not offered beside it');
  });

  test('a clip attached without consent is still not sent', async function(assert) {
    var recording = this.owner.lookup('service:beta-feedback-recording');
    var clip = new Blob(['clip'], { type: 'video/webm' });
    recording.setProperties({ recordingBlob: clip, recordingUrl: window.URL.createObjectURL(clip), recordingSize: 4, recordingConsent: false });
    await render(hbs`<BetaFeedbackForm @isDrawer={{true}} />`);
    await click('.la-beta-feedback__reaction-btn--green'); // "Great"
    await fillIn('#beta_general', 'This is long enough to send.');
    await click(sendButton(this.element));

    assert.deepEqual(this.sent, [], 'nothing was sent or uploaded');
    assert.dom('[data-test-validation-banner]').hasText(i18n.t('beta_feedback_validation_banner', "Please review the highlighted fields below and fix any issues before sending."));
    assert.dom('#beta_recording_consent').exists('the consent checkbox is shown');
  });

  // On /beta-feedback the drawer's form (hidden, mounted with @idSuffix="drawer" in templates/application.hbs) comes
  // before the page's form, which passes no suffix (templates/beta-feedback.hbs). Each form must reach only its own fields.
  var twoForms = hbs`<div id="drawer"><BetaFeedbackForm @isDrawer={{true}} @idSuffix="drawer" /></div><div id="page"><BetaFeedbackForm /></div>`;

  test('with the drawer form also rendered, no id is used twice and every label names a field of its own form', async function(assert) {
    await render(twoForms);
    var ids = Array.prototype.map.call(this.element.querySelectorAll('[id]'), function(el) { return el.id; });
    assert.deepEqual(ids.filter(function(id, i) { return ids.indexOf(id) !== i; }), [], 'no id is used twice');
    var strays = [];
    ['drawer', 'page'].forEach(function(name) {
      var form = document.getElementById(name);
      form.querySelectorAll('label[for], [aria-controls], [aria-labelledby]').forEach(function(el) {
        var target = el.getAttribute('for') || el.getAttribute('aria-controls') || el.getAttribute('aria-labelledby');
        var found = document.getElementById(target);
        // aria-controls may name the recording panel before it is opened; a label's field is always there.
        if (found ? !form.contains(found) : !el.hasAttribute('aria-controls')) { strays.push(name + ': ' + target); }
      });
    });
    assert.deepEqual(strays, [], 'every label and aria reference names a field of its own form');
    assert.dom('#page textarea').hasAttribute('id', 'beta_general', 'the page keeps its ids');
  });

  test('an empty send on the page form focuses the page form\'s text box', async function(assert) {
    await render(twoForms);
    await click('#page [data-test-send-button]');
    assert.strictEqual(document.activeElement, this.element.querySelector('#page textarea'), 'the page form\'s text box has focus');
  });

  test('a refused file clears the picker of its own form', async function(assert) {
    await render(twoForms);
    var drawerWrites = 0;
    var drawerInput = document.querySelector('#drawer input[type=file]');
    Object.defineProperty(drawerInput, 'value', { configurable: true, get: function() { return ''; }, set: function() { drawerWrites++; } });
    // triggerEvent gives the page's input the files, and empties them again when its value is cleared (@ember/test-helpers buildFileEvent).
    await triggerEvent('#page input[type=file]', 'change', { files: [new File(['x'], 'notes.txt', { type: 'text/plain' })] });
    assert.strictEqual(document.querySelector('#page input[type=file]').files.length, 0, 'the page form\'s picker was cleared');
    assert.strictEqual(drawerWrites, 0, 'the drawer form\'s picker was not touched');
  });

  test('the empty-form message is tied to the text box', async function(assert) {
    await render(hbs`<BetaFeedbackForm />`);
    assert.dom('#beta_general').doesNotHaveAttribute('aria-describedby', 'not before a send');
    await click(sendButton(this.element));
    var banner = this.element.querySelector('[data-test-validation-banner]');
    assert.dom('#beta_general').hasAttribute('aria-describedby', banner.id, 'the text box points at the message');
    assert.true(!!banner.id, 'the message has an id');
  });
});
