import { setupApplicationTest } from 'ember-qunit';
import { setupMirage } from 'ember-cli-mirage/test-support';
import { visit, click, fillIn } from '@ember/test-helpers';

const QUnit = window.QUnit; // register against window.QUnit: see tests/acceptance/README.md

/* The Contact page's message box was filled through its content, which sets only the starting value: Clear (and a
   successful send) emptied `message`, but the box kept showing the typed text (2026-12-14). */
QUnit.module('Acceptance | Contact page Clear', function(hooks) {
  setupApplicationTest(hooks);
  setupMirage(hooks);

  QUnit.test('Clear empties the message box', async function(assert) {
    await visit('/contact');
    await fillIn('#contact_message', 'A typed message.');
    await click('.la-contact-form__actions .la-btn--ghost'); // Clear
    assert.dom('#contact_message').hasValue('', 'the message box is empty');
  });
});
