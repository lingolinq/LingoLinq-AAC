import { module, test } from 'qunit';
import Service from '@ember/service';
import RSVP from 'rsvp';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, click, settled, waitUntil } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';
import modal from 'frontend/utils/modal';

// KAN-258 staging test: after Send, the drawer jumped so the Send button was only partly in view, then
// closed with nothing in the drawer saying the feedback was sent.
module('Integration | Component | beta feedback form sending', function(hooks) {
  setupRenderingTest(hooks);

  hooks.beforeEach(function() {
    this.owner.register('service:app-state', Service.extend({ sessionUser: null }));
    this.owner.register('service:router', Service.extend({}));
    this.owner.register('service:persistence', Service.extend({}));
    var test = this;
    test.sent = [];
    this.owner.lookup('service:persistence').ajax = function(url) {
      test.sent.push(url);
      return RSVP.resolve({});
    };
    stub(modal, 'success', function() { });
    stub(modal, 'error', function() { });
  });

  hooks.afterEach(function() {
    restoreStubs();
  });

  function sendButton(element) {
    return element.querySelector('.la-beta-feedback__actions .la-btn--primary');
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
    assert.strictEqual(sendButton(this.element).textContent.trim(), 'Uploading recording...', 'the button says what is happening');
    var status = this.element.querySelector('[aria-live="polite"].sr-only');
    assert.ok(status, 'a live region announces the upload');
    assert.strictEqual(status.textContent.trim(), 'Uploading recording...', 'so screen readers still hear it');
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
    await waitUntil(function() { return sendButton(element).textContent.trim() === 'Sent. Thank you!'; }, { timeout: 2000 });

    assert.deepEqual(this.sent, ['/api/v1/messages'], 'the feedback was sent');
    assert.strictEqual(closed, 0, 'the drawer is still open');
    assert.strictEqual(sendButton(this.element).textContent.trim(), 'Sent. Thank you!', 'and the button says it was sent');
    assert.true(sendButton(this.element).disabled, 'it cannot be sent twice');
    var box = scroller.getBoundingClientRect(), button = sendButton(this.element).getBoundingClientRect();
    assert.true(button.top >= box.top, 'the button top is in view once the sent clip leaves the form above it');
    assert.true(button.bottom <= box.bottom, 'and so is its bottom');

    await clicking;
    assert.strictEqual(closed, 1, 'then the drawer closes');
    assert.strictEqual(sendButton(this.element).textContent.trim(), 'Send beta feedback', 'ready for the next feedback when it opens again');
    assert.false(sendButton(this.element).disabled);
  });
});
