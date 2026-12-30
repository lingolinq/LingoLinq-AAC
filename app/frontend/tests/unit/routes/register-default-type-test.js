import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import { setupTest } from '../../helpers';

/* CREATE ACCOUNT STARTS WITH "COMMUNICATOR" CHOSEN (2026-12-28, two-step signup).
 * Most sign-ups are for a communicator, so step 1 preselects it. A type already on
 * the model is kept.
 */
module('Unit | Route | register default registration type', function(hooks) {
  setupTest(hooks);

  function setUp(owner, preferences, googleError) {
    var route = owner.lookup('route:register');
    var controller = owner.lookup('controller:register');
    controller.set('google_error', googleError || null);
    controller.set('start_code', false);
    route.set('appState', EmberObject.create({ domain_settings: { full_domain: true } }));
    var model = EmberObject.create({ preferences: preferences, reg_params: {} });
    route.setupController(controller, model);
    return controller;
  }

  test('preselects communicator', function(assert) {
    var controller = setUp(this.owner, {});
    assert.strictEqual(controller.get('model.preferences.registration_type'), 'communicator');
    assert.strictEqual(controller.get('registration_role'), 'communicator');
    assert.true(controller.get('registrationTypeChosen'), 'Continue needs only a birth date');
  });

  test('keeps a type the model already has', function(assert) {
    var controller = setUp(this.owner, { registration_type: 'teacher' });
    assert.strictEqual(controller.get('model.preferences.registration_type'), 'teacher');
    assert.strictEqual(controller.get('registration_role'), 'supporter', 'role follows the type, so Create Account is not silently refused');
    assert.false(controller.get('roleIncomplete'));
  });

  test('a refused Google start code opens the start code field', function(assert) {
    var controller = setUp(this.owner, {}, 'start_code');
    assert.true(controller.get('start_code'));
    assert.strictEqual(controller.get('registrationStep'), 'about');
  });

  test('leaving the page clears a refused Google start, so a later visit does not show it again', function(assert) {
    var route = this.owner.lookup('route:register');
    var controller = setUp(this.owner, {}, 'start_code');
    route.resetController(controller, true);
    assert.strictEqual(controller.get('google_error'), null);
  });
});
