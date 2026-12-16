import { setupApplicationTest } from 'ember-qunit';
import { setupMirage } from 'ember-cli-mirage/test-support';
import { visit, click, fillIn, waitUntil } from '@ember/test-helpers';
import RSVP from 'rsvp';
import modal from 'frontend/utils/modal';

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

  // A successful send runs Clear (controllers/contact.js submit_message -> reset), and the cleared box now reaches the
  // screen, so text typed while the send was running would be erased without being sent. The box is read-only while
  // it runs, as the Beta feedback boxes are.
  QUnit.test('the message box cannot be typed in while the message is sending', async function(assert) {
    assert.expect(3); // the assertions run inside try/finally, which restores modal.success
    var answer = RSVP.defer();
    var realSuccess = modal.success;
    // Mirage resolves whatever a handler returns (miragejs route-handler), so the send stays open until `answer`. The
    // server's namespace is api/v1 (mirage/config.js), so the route is '/messages'.
    this.server.post('/messages', function() { return answer.promise.then(function() { return {}; }); });
    modal.success = function() { };
    try {
      await visit('/contact');
      await fillIn('#contact_email', 'test.person@example.com');
      await fillIn('#contact_message', 'A typed message.');
      var clicking = click('.la-contact-form__actions .la-btn--primary'); // Send Message
      await waitUntil(function() { return document.querySelector('.la-contact-form__actions .la-btn--primary').disabled; }, { timeout: 2000 });
      assert.true(document.querySelector('#contact_message').readOnly, 'the message box is read-only while sending');
      answer.resolve({});
      await clicking;
      await waitUntil(function() { return !document.querySelector('.la-contact-form__actions .la-btn--primary').disabled; }, { timeout: 2000 });
      assert.dom('#contact_message').hasValue('', 'the sent message is cleared');
      assert.false(document.querySelector('#contact_message').readOnly, 'the box can be typed in again after the send');
    } finally {
      modal.success = realSuccess;
    }
  });
});
