import { module, test } from 'qunit';
import { setupTest } from '../../helpers';
import capabilities from 'frontend/utils/capabilities';

/* Preferences in the iOS app (templates/user/preferences.hbs). An iPad is iOS since 2026-12-29 (#1201).
 * - `in_ios_app` (capabilities.ios_app, utils/platform_detect.js) shows the Apple speech-engine notes and hides the
 *   "Windows app" eye-tracker note, in the iPhone and iPad app.
 * - `ios_app` gates the Face ID gaze and head-tracking notes. They claim a native tracker, and the app has none yet
 *   (tracking is the webcam), so they show only once one is there (Traci, 2026-12-29: "do whatever is best practice
 *   here"; this replaced the 2026-12-21 choice to keep them off on the iPad only). */
module('Unit | Controller | user/preferences ios_app', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    this.saved = { system: capabilities.system, installed_app: capabilities.installed_app, ios_app: capabilities.ios_app,
                   head_tracking: capabilities.head_tracking, eye_gaze: capabilities.eye_gaze };
  });

  hooks.afterEach(function() {
    capabilities.system = this.saved.system;
    capabilities.installed_app = this.saved.installed_app;
    capabilities.ios_app = this.saved.ios_app;
    capabilities.head_tracking = this.saved.head_tracking;
    capabilities.eye_gaze = this.saved.eye_gaze;
  });

  // A native head tracker reports `available` on capabilities.head_tracking (utils/capabilities.js).
  function stubTrackers(context, native) {
    capabilities.head_tracking = Object.assign({}, context.saved.head_tracking, { available: native });
    capabilities.eye_gaze = Object.assign({}, context.saved.eye_gaze, { available: false, native: false });
  }

  function controller(owner) {
    return owner.factoryFor('controller:user/preferences').create();
  }

  test('the iPhone and iPad app get the Apple notes but not the Face ID notes, with no native tracker', function(assert) {
    Object.assign(capabilities, { system: 'iOS', installed_app: true, ios_app: true });
    stubTrackers(this, false);
    var c = controller(this.owner);
    assert.true(c.get('in_ios_app'), 'Apple speech notes, no "Windows app" note');
    assert.false(!!c.get('ios_app'), 'no Face ID notes');
  });

  test('the iOS app gets the Face ID notes once a native tracker is there', function(assert) {
    Object.assign(capabilities, { system: 'iOS', installed_app: true, ios_app: true });
    stubTrackers(this, true);
    assert.true(!!controller(this.owner).get('ios_app'));
  });

  test('iPad Safari and the Android app get neither', function(assert) {
    Object.assign(capabilities, { system: 'iOS', installed_app: false, ios_app: false });
    assert.false(controller(this.owner).get('in_ios_app'), 'iPad Safari');
    Object.assign(capabilities, { system: 'Android', installed_app: true, ios_app: false });
    var android = controller(this.owner);
    assert.false(android.get('in_ios_app'), 'Android app');
    assert.false(!!android.get('ios_app'), 'Android app, Face ID notes');
  });
});
