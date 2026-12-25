import { module, test } from 'qunit';
import { setupTest } from '../../helpers';
import capabilities from 'frontend/utils/capabilities';

/* Preferences in the iOS app (templates/user/preferences.hbs). An iPad's user agent says Mac (#1201), so `system` is
 * "Mac" in the iPad app.
 * - `in_ios_app` (capabilities.ios_app, utils/platform_detect.js) shows the Apple speech-engine notes and hides the
 *   "Windows app" eye-tracker note: both are right in the iPad app as in the iPhone app.
 * - `ios_app` still gates the Face ID gaze and head-tracking notes on `system == 'iOS'`. The app has no native gaze or
 *   head tracker yet, so those notes would be wrong on an iPad (Traci, 2026-12-21: option 1, keep them as they are;
 *   their wording is a follow-up for native eye gaze). */
module('Unit | Controller | user/preferences ios_app', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    this.saved = { system: capabilities.system, installed_app: capabilities.installed_app, ios_app: capabilities.ios_app };
  });

  hooks.afterEach(function() {
    capabilities.system = this.saved.system;
    capabilities.installed_app = this.saved.installed_app;
    capabilities.ios_app = this.saved.ios_app;
  });

  function controller(owner) {
    return owner.factoryFor('controller:user/preferences').create();
  }

  test('the iPad app, whose system reads Mac, gets the Apple notes but not the Face ID notes', function(assert) {
    Object.assign(capabilities, { system: 'Mac', installed_app: true, ios_app: true });
    var c = controller(this.owner);
    assert.true(c.get('in_ios_app'), 'Apple speech notes, no "Windows app" note');
    assert.false(!!c.get('ios_app'), 'Face ID notes stay off');
  });

  test('the iPhone app gets both', function(assert) {
    Object.assign(capabilities, { system: 'iOS', installed_app: true, ios_app: true });
    var c = controller(this.owner);
    assert.true(c.get('in_ios_app'));
    assert.true(!!c.get('ios_app'));
  });

  test('iPad Safari and the Android app get neither', function(assert) {
    Object.assign(capabilities, { system: 'Mac', installed_app: false, ios_app: false });
    assert.false(controller(this.owner).get('in_ios_app'), 'iPad Safari');
    Object.assign(capabilities, { system: 'Android', installed_app: true, ios_app: false });
    var android = controller(this.owner);
    assert.false(android.get('in_ios_app'), 'Android app');
    assert.false(!!android.get('ios_app'), 'Android app, Face ID notes');
  });
});
