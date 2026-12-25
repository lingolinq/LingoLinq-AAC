import { module, test } from 'qunit';
import Service from '@ember/service';
import { setupTest } from '../../helpers';
import capabilities from 'frontend/utils/capabilities';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';

/* With no loaded user, templates/index.hbs shows the marketing landing page on the full
 * website and the sign-in form otherwise. The installed app ships `full_domain: true` (it
 * needs sign-up and pricing), but it must open on sign-in, never the landing page: also
 * when a saved sign-in's account cannot load (offline, or the server unreachable).
 */
module('Unit | Controller | index landing page in the installed app', function(hooks) {
  setupTest(hooks);

  hooks.afterEach(function() {
    restoreStubs();
  });

  function controllerWith(context, domain_settings) {
    context.owner.unregister('service:app-state');
    context.owner.register('service:app-state', Service.extend({ domain_settings: domain_settings, currentUser: null }));
    return context.owner.lookup('controller:index');
  }

  test('the full website shows the landing page', function(assert) {
    stub(capabilities, 'installed_app', false);
    assert.true(!!controllerWith(this, { full_domain: true }).get('showLandingPage'));
  });

  test('the installed app never shows the landing page', function(assert) {
    stub(capabilities, 'installed_app', true);
    assert.false(!!controllerWith(this, { full_domain: true }).get('showLandingPage'));
  });

  test('a site without the full domain never shows it', function(assert) {
    stub(capabilities, 'installed_app', false);
    assert.false(!!controllerWith(this, { full_domain: false }).get('showLandingPage'));
  });

  /* The sign-in fallback carries its own logo only where the navbar shows none, signed out: embedded
   * or no_linky (components/app-navbar.hbs). The installed app shows none, since the card's heading
   * names the app. Signed in (a saved sign-in whose account did not load), the navbar's own logo is there. */
  function logoController(context, state, signed_in) {
    context.owner.unregister('service:app-state');
    context.owner.register('service:app-state', Service.extend(Object.assign({ domain_settings: {}, currentUser: null }, state)));
    var controller = context.owner.lookup('controller:index');
    controller.set('applicationController', { isSessionAuthenticated: signed_in });
    return controller;
  }

  test('signed out in the installed app, the sign-in page shows no logo', function(assert) {
    assert.false(logoController(this, { installed_app: true }, false).get('showOwnLogo'));
    // The installed app on iOS is also no_linky (services/app-state.js), which alone would show one.
    assert.false(logoController(this, { installed_app: true, no_linky: true }, false).get('showOwnLogo'));
  });

  test('signed out embedded or no_linky, the sign-in page shows its own logo', function(assert) {
    assert.true(logoController(this, { embedded: true }, false).get('showOwnLogo'));
    assert.true(logoController(this, { no_linky: true }, false).get('showOwnLogo'));
  });

  test('with a saved sign-in, the navbar carries the logo', function(assert) {
    assert.false(logoController(this, { installed_app: true }, true).get('showOwnLogo'));
  });

  test('signed out on the website, the navbar carries the logo', function(assert) {
    assert.false(logoController(this, {}, false).get('showOwnLogo'));
  });
});
