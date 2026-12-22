import { module, test } from 'qunit';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import persistence from 'frontend/utils/persistence';

/* On /login/device the device step is always shown (templates/login/device.hbs passes @deviceStep), so an error from
   "Trust this Device" or "This is a Shared Device" has to appear inside the device step, or the buttons look dead
   (components/login-form.js login_followup sets login_error; the sign-in form that also shows it is hidden). */
module('Integration | Component | login-form device step error', function(hooks) {
  setupRenderingTest(hooks);

  // Without a browser token the form keeps checking for one (login-form.js check_for_missing_token) and never settles.
  var priorToken;
  hooks.beforeEach(function() {
    priorToken = persistence.get('browserToken');
    persistence.set('browserToken', 'test-browser-token');
  });
  hooks.afterEach(function() {
    persistence.set('browserToken', priorToken);
  });

  test('the device step shows the error from a failed answer', async function(assert) {
    await render(hbs`<LoginForm @deviceStep={{true}} @login_error="Retrieving login settings failed" />`);
    assert.dom('.login-device-buttons').exists('the device step is shown');
    assert.dom('.login-error').exists({ count: 1 });
    assert.dom('.login-error').hasText('Retrieving login settings failed');
    assert.dom('.login-error').hasAttribute('role', 'alert', 'read out by a screen reader; focus stays on the button');
  });

  test('the sign-in form shows its error once', async function(assert) {
    await render(hbs`<LoginForm @login_error="Invalid user name or password" />`);
    assert.dom('.login-device-buttons').doesNotExist('the device step is not shown');
    assert.dom('.login-error').exists({ count: 1 });
  });

  test('the device step shows no error box when there is none', async function(assert) {
    await render(hbs`<LoginForm @deviceStep={{true}} />`);
    assert.dom('.login-device-buttons').exists();
    assert.dom('.login-error').doesNotExist();
  });
});
