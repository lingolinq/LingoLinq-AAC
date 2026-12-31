import { module, test } from 'qunit';
import { detect_platform } from 'frontend/utils/platform_detect';
import capabilities from 'frontend/utils/capabilities';
import speecher from 'frontend/utils/speecher';

/* An iPad reports a Mac agent. Since the switch it is iOS (#1201), and iOS speech without a system version runs at a
 * fifth of its rate (utils/speecher.js adjusted_rate, `too_fast_voice`). These run detection on an iPad's agent and
 * then ask speecher for the rate, so the version the detection gives is the one speech uses. */
module('Unit | Utility | iPad speech rate after detection', function(hooks) {
  var IPAD_SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
  var IPAD_APP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';
  var KEYS = ['system', 'browser', 'system_version', 'ios_version', 'mobile', 'installed_app', 'ios_device', 'ios_app', 'readable_device_name', 'subsystem'];

  hooks.beforeEach(function() {
    var saved = this.saved = {};
    KEYS.forEach(function(key) { saved[key] = capabilities[key]; });
  });

  hooks.afterEach(function() {
    var saved = this.saved;
    KEYS.forEach(function(key) { capabilities[key] = saved[key]; });
  });

  function detect_into_capabilities(nav, win, installed_app) {
    var found = { installed_app: installed_app };
    detect_platform(found, nav, win || {});
    KEYS.forEach(function(key) { capabilities[key] = found[key]; });
  }

  test('iPad Safari speaks at the iOS rate, not a fifth of it', function(assert) {
    detect_into_capabilities({ userAgent: IPAD_SAFARI, maxTouchPoints: 5 }, {}, false);
    assert.strictEqual(speecher.adjusted_rate(1.0, 'com.apple.voice.compact.en-US.Samantha'), 1.1);
    var fast = speecher.adjusted_rate(2.0, 'com.apple.voice.compact.en-US.Samantha');
    assert.true(Math.abs(fast - 1.4) < 1e-9, 'rate 2.0 becomes 1.4 (' + fast + ')');
  });

  test('the iPad app speaks at the iOS rate, not a fifth of it', function(assert) {
    detect_into_capabilities({ userAgent: IPAD_APP, maxTouchPoints: 5 }, { Capacitor: { getPlatform: function() { return 'ios'; } } }, true);
    assert.strictEqual(speecher.adjusted_rate(1.0, 'com.apple.voice.compact.en-US.Samantha'), 1.1);
  });
});
