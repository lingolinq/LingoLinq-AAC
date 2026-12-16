import { module, test } from 'qunit';
import Component from '@ember/component';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, click, fillIn } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';

// The note box was filled through its content, which sets only the starting value: once the supervisor had typed,
// picking a template changed `note` (what Save stores) but not what the box showed (2026-12-14).
module('Integration | Component | record note templates', function(hooks) {
  setupRenderingTest(hooks);

  hooks.beforeEach(function() {
    // The test setup has already created app-state (tests/helpers/index.js), so set the user on that instance.
    this.owner.lookup('service:app-state').set('currentUser', { all_note_templates: [{ title: 'Session', text: 'Template text for the session.' }] });
    // The component draws the video section on its first render, before didInsertElement picks text; the real video
    // recorder needs the content-grabbers setup this test does not do.
    this.owner.register('component:video-recorder', Component.extend({ tagName: '' }));
    this.set('model', { type: 'note' });
  });

  test('picking a template shows its text in the note box after typing', async function(assert) {
    await render(hbs`<RecordNote @model={{this.model}} />`);
    await fillIn('#note', 'Typed first.');
    await click('.md-record-note-template-list a');
    assert.strictEqual(this.element.querySelector('#note').value, 'Template text for the session.', 'the box shows the template');
  });
});
