import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { settled } from '@ember/test-helpers';
import { setupTest } from '../../helpers';

/* #1640: a sign-up refused by the server's rate limit gets its own error, so register.hbs shows
 * "Too many requests" instead of "There was an unexpected error while registering". The rejection is
 * the app's $.ajax wrapper shape (utils/extras.js ajax_reject), passed through by DSExtend.createRecord. */
module('Unit | Route | register rate limited', function(hooks) {
  setupTest(hooks);

  function saveWith(owner, rejection) {
    var user = EmberObject.create({ terms_agree: true, preferences: {}, save: function() { return RSVP.reject(rejection); } });
    var controller = EmberObject.create({ model: user, _classifyUnder16: function() { return false; } });
    var route = owner.factoryFor('route:register').create({ persistence: EmberObject.create({ online: true }) });
    route.set('controller', controller);
    route.send('saveProfile');
    return controller;
  }

  test('a 429 sets the rate-limited error', async function(assert) {
    var controller = saveWith(this.owner, {fakeXHR: {status: 429, responseText: "Retry later\n"}, message: 'error', result: ''});
    await settled();
    assert.deepEqual(controller.get('registering'), {error: {rate_limited: true}});
  });

  test('another failure keeps the generic error', async function(assert) {
    var controller = saveWith(this.owner, {fakeXHR: {status: 500}, message: 'error', result: ''});
    await settled();
    assert.deepEqual(controller.get('registering'), {error: true});
  });
});
