import { module, test } from 'qunit';
import Service from '@ember/service';
import { settled } from '@ember/test-helpers';
import RSVP from 'rsvp';
import { setupTest } from '../../helpers';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';
import modal from 'frontend/utils/modal';

module('Unit | Component | beta feedback form recording', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    this.owner.register('service:app-state', Service.extend({
      sessionUser: null
    }));
    this.owner.register('service:persistence', Service.extend({}));
    this.owner.register('service:router', Service.extend({}));
  });

  hooks.afterEach(function() {
    restoreStubs();
  });

  /* #1479: the drawer, and the form inside it, are not rendered on board pages
   * (templates/application.hbs, `hide_beta_feedback_on_boards`). Opening a board therefore
   * destroys the form. A recording started before that must keep running, and the clip it
   * produces must be in the next form the person opens. */
  module('a recording outlives the form (#1479)', function(hooks) {
    hooks.beforeEach(function() {
      var test = this;
      test.recorders = [];
      // Like a real MediaStreamTrack: stop() does not fire `ended`, but a recorder whose
      // tracks have all ended stops by itself.
      test.track = {
        stopped: false,
        onended: null,
        stop: function() {
          this.stopped = true;
          test.recorders.forEach(function(r) {
            if (r.state === 'recording' && r.stream.getVideoTracks().every(function(t) { return t.stopped; })) {
              r.stop();
            }
          });
        }
      };
      test.startThrows = false;
      test.displayStream = {
        getVideoTracks: function() { return [test.track]; },
        getAudioTracks: function() { return []; },
        getTracks: function() { return [test.track]; }
      };
      var FakeRecorder = function(stream, opts) {
        this.stream = stream;
        this.opts = opts;
        this.state = 'inactive';
        test.recorders.push(this);
      };
      FakeRecorder.prototype.start = function() {
        if (test.startThrows) { throw new Error('NotSupportedError'); }
        this.state = 'recording';
      };
      // Like a real MediaRecorder: the stop event is queued, not fired inside stop().
      FakeRecorder.prototype.stop = function() {
        if (this.state !== 'recording') { return; }
        this.state = 'inactive';
        var recorder = this;
        Promise.resolve().then(function() { if (recorder.onstop) { recorder.onstop(); } });
      };
      FakeRecorder.isTypeSupported = function() { return true; };
      stub(window, 'MediaRecorder', FakeRecorder);
      if (navigator.mediaDevices) {
        stub(navigator.mediaDevices, 'getUserMedia', function() { return RSVP.reject({ name: 'NotAllowedError' }); });
      }
      test.successes = [];
      stub(modal, 'success', function(message) { test.successes.push(message); });
      stub(modal, 'error', function() { });
    });

    function newForm(context) {
      var form = context.owner.factoryFor('component:beta-feedback-form').create();
      form.set('recordingSupported', true);
      form._getDisplayMediaWithCurrentTabHint = function() { return RSVP.resolve(context.displayStream); };
      return form;
    }

    async function startRecordingIn(form) {
      form.set('recordingConsent', true);
      form.send('startRecording');
      await settled();
    }

    test('destroying the form does not stop the recording', async function(assert) {
      var form = newForm(this);
      await startRecordingIn(form);
      assert.strictEqual(this.recorders.length, 1, 'a recorder was started');
      assert.strictEqual(this.recorders[0].state, 'recording');

      form.destroy();
      await settled();

      assert.strictEqual(this.recorders[0].state, 'recording', 'still recording after the form is gone');
      assert.false(this.track.stopped, 'the shared screen is not released');
      assert.deepEqual(this.successes, [], 'no "Recording attached" toast while nothing was attached');
    });

    test('a recording stopped while the form is gone is attached to the next form', async function(assert) {
      var form = newForm(this);
      await startRecordingIn(form);
      form.destroy();
      await settled();

      // The browser's own "Stop sharing" bar ends the video track while the person is on a board.
      this.track.onended();
      await settled();

      var next = newForm(this);
      assert.false(next.get('isRecording'));
      assert.ok(next.get('recordingBlob'), 'the clip is in the form opened afterwards');
      assert.ok(next.get('recordingUrl'), 'and it has a preview URL');
      assert.true(next.get('recordingConsent'), 'the consent given for it is kept with it');
      assert.strictEqual(this.successes.length, 1, 'the "Recording attached" toast is now true');
      next.destroy();
    });

    test('a recording can be stopped from the next form', async function(assert) {
      var form = newForm(this);
      await startRecordingIn(form);
      form.destroy();
      await settled();

      var next = newForm(this);
      assert.true(next.get('isRecording'), 'the next form shows the recording as running');
      next.send('stopRecording');
      await settled();

      assert.strictEqual(this.recorders[0].state, 'inactive');
      assert.ok(next.get('recordingBlob'));
      assert.true(this.track.stopped, 'stopping releases the shared screen');
      next.destroy();
    });

    test('cancelling the screen picker keeps a clip already attached', async function(assert) {
      var form = newForm(this);
      await startRecordingIn(form);
      form.send('stopRecording');
      await settled();
      var clip = form.get('recordingBlob');
      assert.ok(clip);

      form._getDisplayMediaWithCurrentTabHint = function() { return RSVP.reject({ name: 'NotAllowedError' }); };
      form.send('startRecording');
      await settled();

      assert.strictEqual(form.get('recordingBlob'), clip, 'the earlier clip is still attached');
      assert.false(form.get('isRecording'));
      form.destroy();
    });

    test('removing a recording that is still running discards it', async function(assert) {
      var form = newForm(this);
      await startRecordingIn(form);
      form.send('clearRecording');
      await settled();

      assert.false(form.get('isRecording'));
      assert.notOk(form.get('recordingBlob'), 'the discarded recording does not come back');
      assert.deepEqual(this.successes, [], 'and no "Recording attached" toast');
      assert.true(this.track.stopped, 'the shared screen is released');
      assert.false(!!window.LingoLinqBetaFeedbackRecordingActive, 'speech leaves the capturable path');
      form.destroy();
    });

    test('a recorder that fails to start leaves nothing claiming to record', async function(assert) {
      this.startThrows = true;
      var form = newForm(this);
      await startRecordingIn(form);

      assert.false(form.get('isRecording'));
      assert.false(!!window.LingoLinqBetaFeedbackRecordingActive, 'speech stays on its normal path');
      assert.true(this.track.stopped, 'the shared screen is released');
      form.destroy();
    });

    test('signing out drops the clip, a running recording and the consent', async function(assert) {
      var form = newForm(this);
      await startRecordingIn(form);
      form.destroy();
      await settled();

      this.owner.lookup('service:beta-feedback-recording').reset();
      await settled();

      var next = newForm(this);
      assert.false(next.get('isRecording'));
      assert.notOk(next.get('recordingBlob'));
      assert.false(next.get('recordingConsent'), 'the next person has not consented');
      assert.notOk(next.get('recordingConsentAcceptedAt'));
      assert.true(this.track.stopped);
      assert.deepEqual(this.successes, []);
      next.destroy();
    });

    async function sendFrom(form) {
      form.setProperties({ reaction: 'great', general_feedback: 'This is long enough to send.' });
      form.send('submit_feedback');
      await settled();
    }

    test('sending while a recording runs stops it and sends its clip', async function(assert) {
      var messages = [];
      var clip = null;
      this.owner.lookup('service:persistence').ajax = function(url, opts) {
        messages.push(JSON.parse(opts.data).message);
        return RSVP.resolve({});
      };
      var form = newForm(this);
      form.uploadRecordingIfNeeded = function() {
        clip = this.get('recordingBlob');
        return RSVP.resolve({ id: '9', token: 'tok' });
      };
      await startRecordingIn(form);
      await sendFrom(form);

      assert.ok(clip, 'the clip was ready when the upload ran');
      assert.strictEqual(messages.length, 1);
      assert.strictEqual(messages[0].recording_id, '9', 'the feedback carries the recording');
      assert.true(this.track.stopped, 'the shared screen is released');
      assert.notOk(form.get('recordingBlob'), 'the sent clip is gone from the form');
      assert.deepEqual(this.successes, ['Sending beta feedback...', 'Thank you! Your beta feedback was sent.'], 'no "Recording attached" in between');
      form.destroy();
    });

    test('sending while a recording runs needs consent, and keeps recording without it', async function(assert) {
      this.owner.lookup('service:persistence').ajax = function() { throw new Error('nothing should be sent'); };
      var form = newForm(this);
      await startRecordingIn(form);
      form.set('recordingConsent', false);
      await sendFrom(form);

      assert.true(form.get('errors.recording'));
      assert.true(form.get('isRecording'), 'the recording is not lost');
      form.destroy();
    });

    test('an upload that ends after the form is gone still updates the recording state', async function(assert) {
      var upload = RSVP.defer();
      this.owner.lookup('service:persistence').ajax = function(url) {
        return url === '/api/v1/beta_feedback_recordings' ? upload.promise : RSVP.resolve({});
      };
      var form = newForm(this);
      await startRecordingIn(form);
      form.send('stopRecording');
      await settled();
      var sending = form.uploadRecordingIfNeeded().catch(function() { });
      assert.true(form.get('recordingUploading'));

      form.destroy();
      await settled();
      assert.true(form.isDestroyed, 'the form is really gone before the upload ends');
      upload.reject({ error: 'offline' });
      await sending;
      await settled();

      var next = newForm(this);
      assert.false(next.get('recordingUploading'), 'the next form is not stuck on "Uploading recording..."');
      assert.ok(next.get('recordingError'), 'it says the upload failed');
      assert.ok(next.get('recordingBlob'), 'and the clip is still there to send again');
      next.destroy();
    });

    test('removing the recording clears it for every form', async function(assert) {
      var form = newForm(this);
      await startRecordingIn(form);
      form.send('stopRecording');
      await settled();
      assert.ok(form.get('recordingBlob'));

      form.send('clearRecording');
      form.destroy();

      var next = newForm(this);
      assert.notOk(next.get('recordingBlob'));
      assert.notOk(next.get('recordingUrl'));
      next.destroy();
    });
  });
});
