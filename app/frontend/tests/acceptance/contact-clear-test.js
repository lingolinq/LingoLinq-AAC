import { setupApplicationTest } from 'ember-qunit';
import { setupMirage } from 'ember-cli-mirage/test-support';
import { visit, click, fillIn, waitUntil, settled } from '@ember/test-helpers';
import { Response } from 'miragejs';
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

  // A failed send keeps the message and unlocks the box (review of #1566).
  QUnit.test('the message box keeps the text and can be typed in after a failed send', async function(assert) {
    assert.expect(3); // the assertions run inside try/finally, which restores modal.error
    var realError = modal.error;
    var errorsShown = 0;
    this.server.post('/messages', function() { return new Response(500, {}, { error: 'test failure' }); });
    modal.error = function() { errorsShown++; };
    try {
      await visit('/contact');
      await fillIn('#contact_email', 'test.person@example.com');
      await fillIn('#contact_message', 'A typed message.');
      await click('.la-contact-form__actions .la-btn--primary'); // Send Message
      await waitUntil(function() { return !document.querySelector('.la-contact-form__actions .la-btn--primary').disabled; }, { timeout: 2000 });
      assert.strictEqual(errorsShown, 1, 'the send failed and said so');
      assert.dom('#contact_message').hasValue('A typed message.', 'the message is kept');
      assert.false(document.querySelector('#contact_message').readOnly, 'the box can be typed in again');
    } finally {
      modal.error = realError;
    }
  });

  // A signed-in person who opens /contact directly starts typing before their account loads; when it loads, the page
  // fills in their name and email, and must not empty the message (adversarial review of #1566).
  QUnit.test('the message typed before the account loads is kept when it loads', async function(assert) {
    await visit('/contact');
    await fillIn('#contact_message', 'A typed message.');
    this.owner.lookup('service:app-state').set('currentUser', { name: 'Test Student', email: 'test.student@example.com' });
    await settled();
    assert.dom('#contact_name').hasValue('Test Student', 'the name is filled in');
    assert.dom('#contact_email').hasValue('test.student@example.com', 'so is the email');
    assert.dom('#contact_message').hasValue('A typed message.', 'the message is kept');
  });

  // The Recipient dropdown kept showing the last pick after Clear, while the message would go to general info
  // (components/bound-select.js remembered the picked label; 2026-12-16).
  QUnit.test('Clear shows the default recipient again', async function(assert) {
    await visit('/contact');
    await click('#contact_recipient');
    var support = Array.from(document.querySelectorAll('.bound-select__option')).find(function(o) { return o.textContent.trim() === 'Technical Support'; });
    await click(support);
    assert.dom('#contact_recipient').hasText('Technical Support', 'the pick is shown');
    await click('.la-contact-form__actions .la-btn--ghost'); // Clear
    assert.dom('#contact_recipient').hasText('General Information', 'the default recipient is shown again');
  });
});
