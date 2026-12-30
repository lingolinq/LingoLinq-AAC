import { module, test } from 'qunit';
import { detect_platform } from 'frontend/utils/platform_detect';
import capabilities from 'frontend/utils/capabilities';

/* Platform detection that the suite can reach (#1201, PR #1268).
 *
 * utils/capabilities.js worked out the platform once, when the module loaded, so no test could show that an iPad
 * announcing itself as a Mac is treated as a mobile device: taking the iPad check out of that code left every test
 * green. The block now lives in detect_platform, called with the browser's navigator and window, and these tests
 * call it with made-up ones. `mobile` decides how many requests a sync runs at once, touch handling, the sign-in
 * overlay and autofocus.
 */
module('Unit | Utility | platform detect', function() {
  var MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
  function detect(nav, win, start) {
    var found = Object.assign({}, start);
    detect_platform(found, nav, win || {});
    return found;
  }

  test('an iPad that announces itself as a Mac is a mobile device', function(assert) {
    var ipad = detect({ userAgent: MAC, maxTouchPoints: 5 });
    assert.true(ipad.mobile, 'mobile');
    assert.strictEqual(ipad.system, 'iOS', 'system says iOS (#1201, the full switch approved 2026-12-29)');
    assert.strictEqual(ipad.browser, 'Safari');
  });

  // An iPad's Mac agent has no iOS version, and speech on iOS runs at a fifth of its rate without one
  // (utils/speecher.js adjusted_rate). So the iPad gets Safari's version, or 13: a Mac agent means iPadOS 13 or later.
  test('an iPad that announces itself as a Mac is iOS, with a version, in Safari, Chrome and the app', function(assert) {
    var safari = detect({ userAgent: MAC, maxTouchPoints: 5 });
    assert.deepEqual([safari.mobile, safari.system, safari.browser, safari.system_version], [true, 'iOS', 'Safari', 17], 'Safari');
    var chrome = detect({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.54 Version/17.5 Safari/605.1.15', maxTouchPoints: 5 });
    assert.deepEqual([chrome.system, chrome.browser], ['iOS', 'Chrome'], 'Chrome');
    var IPAD_APP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';
    var app = detect({ userAgent: IPAD_APP, maxTouchPoints: 5 }, { Capacitor: { getPlatform: function() { return 'ios'; } } }, { installed_app: true });
    assert.deepEqual([app.mobile, app.system, app.browser, app.system_version], [true, 'iOS', 'App', 13], 'the app');
    assert.strictEqual(app.readable_device_name, 'App for iOS');
    var old_safari = detect({ userAgent: MAC.replace('Version/17.5', 'Version/12.1'), maxTouchPoints: 5 });
    assert.strictEqual(old_safari.system_version, 13, 'never below 13');
  });

  test('a Mac is not a mobile device', function(assert) {
    var mac = detect({ userAgent: MAC, maxTouchPoints: 0 });
    assert.false(mac.mobile);
    assert.strictEqual(mac.system, 'Mac');
    assert.strictEqual(mac.readable_device_name, 'Safari for Mac');
  });

  test('an iPad or iPhone that says so is iOS and mobile', function(assert) {
    var ipad = detect({ userAgent: 'Mozilla/5.0 (iPad; CPU OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1', appVersion: '5.0 (iPad; CPU OS 16_6 like Mac OS X)' });
    assert.deepEqual([ipad.mobile, ipad.system, ipad.browser, ipad.ios_version, ipad.system_version], [true, 'iOS', 'Safari', 16, 16]);
    var app = detect({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15', appVersion: '' }, {}, { installed_app: true });
    assert.deepEqual([app.mobile, app.system, app.browser], [true, 'iOS', 'App'], 'the installed app');
  });

  test('Android is mobile, in the browser and in the installed app', function(assert) {
    var agent = 'Mozilla/5.0 (Linux; Android 14; Pixel Tablet) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
    var chrome = detect({ userAgent: agent });
    assert.deepEqual([chrome.mobile, chrome.system, chrome.browser, chrome.system_version], [true, 'Android', 'Chrome', '14']);
    var app = detect({ userAgent: agent }, {}, { installed_app: true });
    assert.deepEqual([app.mobile, app.browser], [true, 'App']);
  });

  test('Windows and other desktops are not mobile', function(assert) {
    var windows = detect({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36', maxTouchPoints: 10 });
    assert.deepEqual([windows.mobile, windows.system, windows.browser], [false, 'Windows', 'Chrome'], 'a Windows touch screen');
    var other = detect({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0' });
    assert.deepEqual([other.mobile, other.system, other.browser], [false, 'Desktop', 'Firefox']);
  });

  // #1201: these two flags say what the device and the app really are (an iPad is iOS since the full switch,
  // 2026-12-29). `ios_app` decides whether outside links are hidden (no_linky).
  test('an iPad or iPhone is an iOS device in the browser and in the app; a Mac is not', function(assert) {
    var IPAD_APP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';
    var ipad = detect({ userAgent: MAC, maxTouchPoints: 5 });
    assert.deepEqual([ipad.ios_device, ipad.ios_app], [true, false], 'iPad Safari');
    var ipad_app = detect({ userAgent: IPAD_APP, maxTouchPoints: 5 }, { Capacitor: { getPlatform: function() { return 'ios'; } } }, { installed_app: true });
    assert.deepEqual([ipad_app.ios_device, ipad_app.ios_app, ipad_app.browser, ipad_app.system], [true, true, 'App', 'iOS'], 'the iPad app');
    var iphone_app = detect({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15', appVersion: '' }, {}, { installed_app: true });
    assert.deepEqual([iphone_app.ios_device, iphone_app.ios_app, iphone_app.browser], [true, true, 'App'], 'the iPhone app');
    var mac = detect({ userAgent: MAC, maxTouchPoints: 0 });
    assert.deepEqual([mac.ios_device, mac.ios_app, mac.browser], [false, false, 'Safari'], 'a Mac');
    var android_app = detect({ userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel Tablet) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36' }, {}, { installed_app: true });
    assert.deepEqual([android_app.ios_device, android_app.ios_app], [false, false], 'the Android app');
    // An installed app on a Mac (no touch screen, no Capacitor) is not the iOS app, so no_linky stays off there.
    var mac_app = detect({ userAgent: MAC, maxTouchPoints: 0 }, {}, { installed_app: true });
    assert.deepEqual([mac_app.ios_device, mac_app.ios_app], [false, false], 'an installed app on a Mac');
  });

  test('a name the device already has is kept', function(assert) {
    var named = detect({ userAgent: MAC }, {}, { readable_device_name: 'Classroom iPad 3' });
    assert.strictEqual(named.readable_device_name, 'Classroom iPad 3');
  });

  test('the running app has been through the detection', function(assert) {
    // Nothing else sets `mobile`; without the call in utils/capabilities.js it is undefined.
    assert.strictEqual(typeof capabilities.mobile, 'boolean');
  });
});
