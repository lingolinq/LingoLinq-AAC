import { module, test } from 'qunit';
import capabilities from 'frontend/utils/capabilities';
import speecher from 'frontend/utils/speecher';

/* The iOS app's voice list (utils/speecher.js device_voices). The Capacitor shell speaks through its own bridge,
 * window.polyspeech (lingolinq_mobile www/tts_bridge.js), whose speechSynthesis is marked `capacitor: true` and lists
 * the phone's voices. Measured on an iPhone 18 Pro Max, 2026-12-28: the bridge listed 193 voices and device_voices
 * returned 0, so the app offered none of them. Another engine in an iOS app keeps the old rule (no voices). */
module('Unit | Utility | speecher iOS app voices', function(hooks) {
  var savedFields = ['scope', 'voices', '_built_voices', '_device_voice_count', '_device_voice_key', '_voice_sources'];

  hooks.beforeEach(function() {
    this.saved = {};
    var saved = this.saved;
    savedFields.forEach(function(key) { saved[key] = speecher[key]; });
    this.savedCaps = { system: capabilities.system, installed_app: capabilities.installed_app };
    this.savedAppState = speecher.appState;
    // No user, so building the list does not reach whatever app an earlier test left behind
    speecher.appState = null;
    speecher.set('voices', []);
    speecher._built_voices = null;
    speecher._device_voice_count = null;
    speecher._device_voice_key = null;
    Object.assign(capabilities, { system: 'iOS', installed_app: true });
  });

  hooks.afterEach(function() {
    var saved = this.saved;
    savedFields.forEach(function(key) {
      if(key == 'voices') { speecher.set('voices', saved.voices); } else { speecher[key] = saved[key]; }
    });
    Object.assign(capabilities, this.savedCaps);
    speecher.appState = this.savedAppState;
  });

  var phoneVoices = function() {
    return [
      { default: false, lang: 'en-US', localService: true, name: 'Samantha', voiceURI: 'com.apple.voice.compact.en-US.Samantha' },
      { default: false, lang: 'en-GB', localService: true, name: 'Daniel', voiceURI: 'com.apple.voice.super-compact.en-GB.Daniel' }
    ];
  };
  var engine = function(marks) {
    return Object.assign({ getVoices: function() { return phoneVoices(); } }, marks);
  };

  test('the iOS app lists the voices of its speech bridge', function(assert) {
    speecher.scope = { speechSynthesis: engine({ polyfill: true, capacitor: true }) };
    assert.deepEqual(speecher.device_voices().map(function(v) { return v.name; }), ['Samantha', 'Daniel']);
    speecher.refresh_voices();
    var ids = speecher.get('voiceList').map(function(v) { return v.id; });
    assert.true(ids.includes('com.apple.voice.compact.en-US.Samantha'), 'Samantha is in the picker');
    assert.true(ids.includes('com.apple.voice.super-compact.en-GB.Daniel'), 'Daniel is in the picker');
  });

  test('another speech engine in an iOS app still lists no device voices', function(assert) {
    speecher.scope = { speechSynthesis: engine({}) };
    assert.strictEqual(speecher.device_voices().length, 0);
  });

  test('outside an iOS app the engine\'s voices are listed as before', function(assert) {
    Object.assign(capabilities, { system: 'iOS', installed_app: false });
    speecher.scope = { speechSynthesis: engine({}) };
    assert.strictEqual(speecher.device_voices().length, 2, 'iPhone Safari');
  });
});
