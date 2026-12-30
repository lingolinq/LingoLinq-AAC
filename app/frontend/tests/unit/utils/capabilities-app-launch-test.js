import { module, test } from 'qunit';
import capabilities from 'frontend/utils/capabilities';

/* The ":app" button action launches another app through the Cordova launcher plugin. The Capacitor shell has no
 * window.plugins, so the launch must fail as a rejected promise (the caller then says "App failed to launch"),
 * not throw. */
module('Unit | Utility | capabilities app launch without the plugin', function(hooks) {
  hooks.beforeEach(function() { this.saved = window.plugins; });
  hooks.afterEach(function() { window.plugins = this.saved; });

  test('no window.plugins rejects instead of throwing', function(assert) {
    window.plugins = undefined;
    var result = 'not settled';
    try {
      // capabilities' own promise settles at once; read the outcome in the handlers.
      capabilities.apps.launch('someapp://open').then(function() { result = 'resolved'; }, function(err) { result = err; });
    } catch(e) {
      result = 'threw: ' + e.message;
    }
    assert.deepEqual(result, { error: 'launching not available on this system' });
  });
});
