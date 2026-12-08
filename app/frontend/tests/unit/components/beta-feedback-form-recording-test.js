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
      test.track = { stopped: false, onended: null, stop: function() { this.stopped = true; } };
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
      FakeRecorder.prototype.start = function() { this.state = 'recording'; };
      FakeRecorder.prototype.stop = function() {
        this.state = 'inactive';
        if (this.onstop) { this.onstop(); }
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
