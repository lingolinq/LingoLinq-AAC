import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, settled } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import Component, { setComponentTemplate } from '@ember/component';
import template from 'frontend/templates/user/recordings';
import * as QUnit from 'qunit';

/* KAN-276. When the server skips transcription (JsonApi::Sound transcription_skipped), the page said
   "checking for transcription..." for two hours and then "no transcription". Rows other than the first
   use an old recording, so no polling timer (models/sound.js check_transcription) holds the test open. */
QUnit.module('Integration | recordings transcription status', function(hooks) {
  setupRenderingTest(hooks);

  const NOT_AVAILABLE = /automatic transcription is not available/;

  function push(context, id, attributes) {
    return context.owner.lookup('service:store').push({ data: { id: id, type: 'sound', attributes: Object.assign({
      name: 'Test Recording', url: 'data:audio/wav;base64,', created: '2020-01-01T00:00:00Z'
    }, attributes) } });
  }

  async function show(context, sound) {
    context.owner.register('component:recordings-subject', setComponentTemplate(template, Component.extend({
      app_state: { currentUser: {} },
      model: { user_name: 'tester', permissions: { supervise: true } },
      recordings: [sound],
      filtered_recordings: [sound],
      ctrlAction: function() { return function() { }; }
    })));
    await render(hbs`<RecordingsSubject />`);
  }

  QUnit.test('a new recording the server skipped says so and is never polled', async function(assert) {
    const sound = push(this, '1_901', { created: new Date().toISOString(), untranscribable: true, transcription_skipped: true });
    await show(this, sound);
    assert.dom('.md-recordings').includesText('automatic transcription is not available');
    assert.notOk(sound.get('transcription_checks'), 'no check was scheduled');
  });

  QUnit.test('a recording already on the page changes as soon as the server reports the skip', async function(assert) {
    const sound = push(this, '1_902', {});
    sound.set('transcription_pending', true);
    await show(this, sound);
    assert.dom('.md-recordings').includesText('checking for transcription...');
    push(this, '1_902', { created: new Date().toISOString(), untranscribable: true, transcription_skipped: true });
    await settled();
    assert.dom('.md-recordings').includesText('automatic transcription is not available');
    assert.dom('.md-recordings').doesNotIncludeText('checking for transcription...');
    sound.check_transcription(); // what each poll runs after its reload
    assert.notOk(sound.get('transcription_pending'), 'no longer waiting');
    assert.notOk(sound.get('transcription_checks'), 'no further check was scheduled');
  });

  QUnit.test('a recording Google could not understand still says no transcription', async function(assert) {
    await show(this, push(this, '1_903', { untranscribable: true }));
    assert.dom('.md-recordings').includesText('no transcription');
    assert.notOk(NOT_AVAILABLE.test(this.element.textContent));
  });

  QUnit.test('a typed transcript wins over the skipped status', async function(assert) {
    await show(this, push(this, '1_904', { transcription: 'good morning', untranscribable: true, transcription_skipped: true }));
    assert.dom('.md-recordings').includesText('good morning');
    assert.notOk(NOT_AVAILABLE.test(this.element.textContent));
  });
});
