import { module, test } from 'qunit';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, click, settled } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';

// #1479: on a board page the feedback form is not rendered, so this is what says a recording is running and stops it.
module('Integration | Component | beta feedback recording control', function(hooks) {
  setupRenderingTest(hooks);

  test('nothing shows when nothing is recording', async function(assert) {
    await render(hbs`<BetaFeedbackRecordingControl />`);
    assert.notOk(this.element.querySelector('.ll-recording-control'));
  });

  test('it shows while recording, stops the recording, and goes away', async function(assert) {
    var recording = this.owner.lookup('service:beta-feedback-recording');
    var stops = 0;
    recording.setProperties({
      isRecording: true,
      mediaRecorder: { state: 'recording', stop: function() { stops++; } }
    });
    await render(hbs`<BetaFeedbackRecordingControl />`);
    assert.strictEqual(this.element.querySelector('[role="status"]').textContent.trim(), 'Recording...');

    assert.strictEqual(this.element.querySelector('.ll-recording-control').getAttribute('aria-label'), 'Stop recording');
    await click('.ll-recording-control');
    assert.strictEqual(stops, 1, 'the recorder is stopped');

    recording.set('isRecording', false); // what the recorder's own stop event does
    await settled();
    assert.notOk(this.element.querySelector('.ll-recording-control'));
  });
});
