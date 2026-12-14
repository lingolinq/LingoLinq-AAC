import {
  describe,
  it,
  xit,
  expect,
  beforeEach,
  afterEach,
  waitsFor,
  runs,
  stub
} from 'frontend/tests/helpers/jasmine';
import { fakeAudio } from 'frontend/tests/helpers/ember_helper';
import RSVP from 'rsvp';
import stashes from '../../utils/_stashes';
import capabilities from '../../utils/capabilities';
import speecher from '../../utils/speecher';
import app_state from '../../utils/app_state';
import persistence from '../../utils/persistence';
import i18n from '../../utils/i18n';
import LingoLinq from '../../app';
import { run as emberRun, later } from '@ember/runloop';

function audioRef(elem, speakId) {
  return { audio: elem, speak_id: speakId || 1 };
}

describe('speecher', function() {
  beforeEach(function() {
    speecher.audio = {};
    speecher.scope = window;
    speecher.sounds = {};
    // Reset deduplication state
    speecher.last_spoken_audio_url = null;
    speecher.last_spoken_audio_time = 0;
    speecher.last_spoken_text = null;
    speecher.last_spoken_text_time = 0;
    speecher.speak_pending_text = null;
    speecher.speak_pending_time = 0;
    speecher.last_utterance = null;
    if (!capabilities.output || typeof capabilities.output.set_target !== 'function') {
      capabilities.output = capabilities.output || {};
    }
    stub(capabilities.output, 'set_target', function() {
      return RSVP.resolve();
    });
  });

  afterEach(function() { endLeftoverUtterances();
    try {
      speecher.stop('all');
    } catch (e) { /* mid-teardown */ }
    speecher.scope = window;
    speecher.audio = {};
    speecher.sounds = {};
    speecher.last_utterance = null; if (window.cloud_speak && window.cloud_speak.audio_elem) { window.cloud_speak.audio_elem.remove(); window.cloud_speak.audio_elem = null; } // the cloud-speech fallback caches one <audio> for the page
  });

  describe('stop', function() {
    it('marks the current utterance cancelled before speechSynthesis.cancel so error handlers do not retry', function() {
      var u = { text: 'hello' };
      speecher.last_utterance = u;
      stub(window.speechSynthesis, 'cancel', function() { });
      speecher.stop('text');
      expect(u._cancelled).toEqual(true);
    });
  });

  describe("has_voice_for", function() {
    var prior;
    beforeEach(function() { prior = speecher.get('voices'); });
    afterEach(function() { speecher.set('voices', prior); });
    it("should match on the language, ignoring region", function() {
      speecher.set('voices', [{lang: 'es-MX', voiceURI: 'a', name: 'a'}]);
      expect(speecher.has_voice_for('es')).toEqual(true);
      expect(speecher.has_voice_for('es_ES')).toEqual(true);
    });
    it("should say no when speech would fall back to a voice in another language", function() {
      speecher.set('voices', [{lang: 'en-US', voiceURI: 'a', name: 'a', default: true}]);
      stub(speecher, 'get_persistence', function() { return {get: function() { return true; }}; });
      expect(speecher.has_voice_for('es')).toEqual(false);
    });
    it("should not warn someone using the device's default voice", function() {
      var priorVoice = speecher.voiceURI;
      speecher.set('voices', [{lang: 'en-US', voiceURI: 'a', name: 'a', default: true}]);
      speecher.voiceURI = 'force_default';
      expect(speecher.has_voice_for('es')).toEqual(true);
      speecher.voiceURI = priorVoice;
    });
    it("should not warn before voices have loaded", function() {
      speecher.set('voices', []);
      expect(speecher.has_voice_for('es')).toEqual(true);
    });
  });

  describe("speak_text", function() {
    beforeEach(function() {
      speecher.appState = app_state;
      speecher.register_services(app_state, null, stashes, null);
      speecher.speaking = false;
      speecher.speaking_from_collection = null;
      speecher.last_spoken_text = null;
      speecher.last_spoken_text_time = 0;
      speecher.speak_pending_text = null;
      speecher.speak_pending_time = 0;
      speecher.current_target = null;
      stub(speecher.scope, 'SpeechSynthesisUtterance', function() {
        this.text = '';
        this.rate = 1;
        this.volume = 1;
        this.pitch = 1;
        this.lang = '';
        this.addEventListener = function() { }; leftoverUtterances.push(this);
        this.removeEventListener = function() { };
      });
      stub(window.speechSynthesis, 'getVoices', function() {
        return speecher.get('voices') || [];
      });
    });

    it("should not error unexpectedly on bad input", function() {
      var spoken = false;
      stub(window.speechSynthesis, 'speak', function() { spoken = true; });
      window.speechSynthesis.bacon = 'asdf';
      expect(function() { speecher.speak_text(null); }).not.toThrow();
      expect(spoken).toEqual(false);
      expect(function() { speecher.speak_text(1234); }).not.toThrow();
      waitsFor(function() { return spoken; });
      runs();
    });

    it("should trigger speech synthesis", function() {
      var spoken = null;
      stub(window.speechSynthesis, 'speak', function(u) { spoken = u.text; });
      expect(function() { speecher.speak_text("hippo"); }).not.toThrow();
      waitsFor(function() { return spoken; });
      runs(function() {
        expect(spoken).toEqual("hippo");
      });
    });

    it("should cancel any existing text utterances", function() {
      var utterance = null;
      var cancelled = false;
      stub(window.speechSynthesis, 'speak', function(u) { utterance = u; });
      stub(window.speechSynthesis, 'cancel', function() { cancelled = true; });
      stub(speecher.scope, 'SpeechSynthesisUtterance', function() { });

      speecher.set('voices', [{default: true, lang: 'asdf', voiceURI: 'asdf', name: 'asdf'}]);
      speecher.speak_text("hippo");
      waitsFor(function() { return cancelled && utterance; });
      runs(function() {
        expect(cancelled).toEqual(true);
        expect(utterance.text).toEqual("hippo");
        expect(utterance.voice).toNotEqual(null);
        expect(utterance.lang).toEqual('asdf');
      });
    });
    it("should use opts.locale over the session speak language when choosing a voice", function() {
      var utterance = null;
      stub(window.speechSynthesis, 'speak', function(u) { utterance = u; });
      stub(window.speechSynthesis, 'cancel', function() { });
      stub(speecher.scope, 'SpeechSynthesisUtterance', function() { });
      speecher.set('voices', [
        {default: true, lang: 'en-US', voiceURI: 'english', name: 'english'},
        {lang: 'es-ES', voiceURI: 'spanish', name: 'spanish'}
      ]);
      speecher.voiceURI = 'english';
      speecher.voiceLang = 'en-US';
      app_state.set('vocalization_locale', 'en');
      speecher.speak_text("sombrero", null, {locale: 'es'});
      waitsFor(function() { return utterance; });
      runs(function() {
        app_state.set('vocalization_locale', null);
        expect(utterance.lang).toEqual('es-ES');
      });
    });
    it("should keep using the session speak language when opts.locale is not passed", function() {
      var utterance = null;
      stub(window.speechSynthesis, 'speak', function(u) { utterance = u; });
      stub(window.speechSynthesis, 'cancel', function() { });
      stub(speecher.scope, 'SpeechSynthesisUtterance', function() { });
      speecher.set('voices', [
        {default: true, lang: 'en-US', voiceURI: 'english', name: 'english'},
        {lang: 'es-ES', voiceURI: 'spanish', name: 'spanish'}
      ]);
      speecher.voiceURI = 'english';
      speecher.voiceLang = 'en-US';
      app_state.set('vocalization_locale', 'es');
      speecher.speak_text("sombrero");
      waitsFor(function() { return utterance; });
      runs(function() {
        app_state.set('vocalization_locale', null);
        expect(utterance.lang).toEqual('es-ES');
      });
    });
    it("should not set a voiceURI or voice or lang for force_default voice", function() {
      var cancelled = false;
      var utterance = null;
      stub(window.speechSynthesis, 'speak', function(u) { utterance = u; });
      stub(window.speechSynthesis, 'cancel', function() { cancelled = true; });
      speecher.speak_text("hippo", 'asdf', {voiceURI: 'force_default'});
      waitsFor(function() { return cancelled && utterance; });
      runs(function() {
        expect(cancelled).toEqual(true);
        expect(utterance.voice).toEqual(null);
        expect(utterance.lang).toEqual('');
        expect(utterance.text).toEqual("hippo");
      });
    });

    it("should speak using alternate voice settings if specified", function() {
      var cancelled = false;
      var utterance = null;
      speecher.alternate_volume = 0.5;
      speecher.alternate_pitch = 2.0;
      speecher.alternate_voiceURI = 'bacon';

      stub(window.speechSynthesis, 'speak', function(u) { utterance = u; });
      stub(window.speechSynthesis, 'cancel', function() { cancelled = true; });
      speecher.speak_text("hippo", 'asdf', {alternate_voice: true});
      waitsFor(function() { return cancelled && utterance; });
      runs(function() {
        expect(cancelled).toEqual(true);
        expect(utterance.voiceURI).toEqual('bacon');
        expect(utterance.volume).toEqual(0.5);
        expect(utterance.pitch).toEqual(2.0);
        expect(utterance.text).toEqual("hippo");
      });
    });
    it('should switch to a locale-appropriate voice if default state has been overridden', function() {
      var cancelled = false;
      var utterance = null;
      app_state.set('vocalization_locale', 'fr');
      speecher.set('voices', [
        {lang: 'fr', voiceURI: 'french1'},
        {lang: 'en', voiceURI: 'english1'},
        {lang: 'fr-US', vouceURI: 'french2'},
        {land: 'en-US', voiceURI: 'english2'}
      ]);
      speecher.volume = 0.5;
      speecher.pitch = 2.0;
      speecher.voiceURI = 'english1';
      speecher.voiceLang = 'en-US';
      speecher.alternate_voiceURI = 'bacon';

      stub(window.speechSynthesis, 'speak', function(u) { utterance = u; });
      stub(window.speechSynthesis, 'cancel', function() { cancelled = true; });
      speecher.speak_text("hippo", 'asdf');
      waitsFor(function() { return cancelled && utterance; });
      runs(function() {
        expect(cancelled).toEqual(true);
        expect(utterance.voiceURI).toEqual('french1');
        expect(utterance.volume).toEqual(0.5);
        expect(utterance.pitch).toEqual(2.0);
        expect(utterance.text).toEqual("hippo");
      });
    });

    it('should switch to a locale-appropriate alternate voice if default state has been overridden', function() {
      var cancelled = false;
      var utterance = null;
      app_state.set('vocalization_locale', 'fr');
      speecher.set('voices', [
        {lang: 'fr', voiceURI: 'french1'},
        {lang: 'en', voiceURI: 'english1'},
        {lang: 'fr-US', vouceURI: 'french2'},
        {land: 'en-US', voiceURI: 'english2'}
      ]);
      speecher.alternate_volume = 0.5;
      speecher.alternate_pitch = 2.0;
      speecher.alternate_voiceURI = 'bacon';
      speecher.alternate_voiceLang = 'en-US';

      stub(window.speechSynthesis, 'speak', function(u) { utterance = u; });
      stub(window.speechSynthesis, 'cancel', function() { cancelled = true; });
      speecher.speak_text("hippo", 'asdf', {alternate_voice: true});
      waitsFor(function() { return cancelled && utterance; });
      runs(function() {
        expect(cancelled).toEqual(true);
        expect(utterance.voiceURI).toEqual('french1');
        expect(utterance.volume).toEqual(0.5);
        expect(utterance.pitch).toEqual(2.0);
        expect(utterance.text).toEqual("hippo");
      });
    });
  });

  describe("adjusted_rate", function() {
    it("should have reasonable default rates based on device", function() {
      var orig_s = capabilities.system;
      var orig_b = capabilities.browser;
      var orig_v = capabilities.system_version;

      capabilities.system = 'Android';
      expect(speecher.adjusted_rate()).toEqual(1.0);
      capabilities.browser = 'Safari';
      expect(speecher.adjusted_rate()).toEqual(1.0);
      capabilities.system_version = 6;
      expect(speecher.adjusted_rate()).toEqual(1.0);
      capabilities.system = 'iOS';
      expect(speecher.adjusted_rate()).toEqual(0.2);
      capabilities.system_version = 9.1;
      expect(speecher.adjusted_rate()).toEqual(1.1);
      capabilities.system_version = 8.0;
      expect(speecher.adjusted_rate()).toEqual(0.2);
      capabilities.browser = 'Web Browser';
      expect(speecher.adjusted_rate()).toEqual(1.1);
      capabilities.system = 'iOS';
      expect(speecher.adjusted_rate(1.0, 'tts:bacon')).toEqual(1.1);

      capabilities.system = orig_s;
      capabilities.browser = orig_b;
      capabilities.system_version = orig_v;
    });
  });

  describe("set_voice", function() {
    beforeEach(function() {
      speecher.appState = app_state;
      speecher.register_services(app_state, null, stashes, null);
      stub(speecher.scope, 'SpeechSynthesisUtterance', function() {
        this.text = '';
        this.rate = 1;
        this.volume = 1;
        this.pitch = 1;
        this.lang = '';
        this.addEventListener = function() { }; leftoverUtterances.push(this);
        this.removeEventListener = function() { };
      });
      stub(window.speechSynthesis, 'getVoices', function() {
        return speecher.get('voices') || [];
      });
    });

    it("should not error if set_voice has not been called", function() {
      var spoken = false;
      stub(window.speechSynthesis, 'speak', function() { spoken = true; });
      expect(function() { speecher.speak_text("hippo"); }).not.toThrow();
      // speak_text schedules the browser call through runLater. Keep this test's
      // constructor and speak stubs installed until that callback has executed;
      // otherwise teardown restores the real Chrome API while the fake utterance
      // is still queued, leaking a global TypeError into this or the next test.
      waitsFor(function() { return spoken; });
      runs(function() {
        expect(spoken).toEqual(true);
      });
    });
    it("should set pitch and volume based on settings", function() {
      speecher.set_voice({volume: 0.5, pitch: 2.0});
      expect(speecher.volume).toEqual(0.5);
      expect(speecher.pitch).toEqual(2.0);
    });
    it("should set alternate pitch and volume based on settings", function() {
      speecher.set_voice({volume: 0.5, pitch: 2.0}, {volume: 0.2, pitch: 1.0});
      expect(speecher.volume).toEqual(0.5);
      expect(speecher.pitch).toEqual(2.0);
      expect(speecher.alternate_volume).toEqual(0.5);
      expect(speecher.alternate_pitch).toEqual(2.0);
    });
  });

  describe("speak_audio", function() {
    var audio = null;
    beforeEach(function() {
      audio = fakeAudio();
      speecher.speaking_from_collection = null;
      speecher.sounds = {};
      stub(speecher, 'assert_audio', function() {
        return { audio: audio, speak_id: 1 };
      });
    });
    it("should not error unexpectedly on bad input", function() {
      speecher.speak_audio(null);
      expect(speecher.audio.text).toEqual(audio);
      expect(audio.listenersAdded).toEqual(true);
      expect(audio.listenersRemoved).not.toEqual(true);
    });
    it("should trigger audio", function() {
      speecher.speak_audio("http://sound.com/boom.mp3");
      waitsFor(function() { return audio.playCalled; });
      runs(function() {
        expect(speecher.audio.text).toEqual(audio);
        expect(audio.pauseCalled).toEqual(true);
        expect(audio.playCalled).toEqual(true);
        expect(audio.listenersAdded).toEqual(true);
        expect(audio.listenersRemoved).not.toEqual(true);
      });
    });
    it("should not error unexpectedly when it can't find the sound element on the page", function() {
      stub(speecher, 'assert_audio', function() {
        return null;
      });
      expect(function() { speecher.speak_audio("http://sound.com/thank_you.mp3"); }).not.toThrow();
      expect(speecher.audio.text).toEqual(undefined);
    });
    it("should rewind sound in case re-playing the same sound again", function() {
      expect(audio.currentTime).not.toEqual(0);
      speecher.speak_audio("http://sound.com/boom.mp3");
      waitsFor(function() { return audio.playCalled; });
      runs(function() {
        expect(speecher.audio.text).toEqual(audio);
        expect(audio.pauseCalled).toEqual(true);
        expect(audio.playCalled).toEqual(true);
        expect(audio.currentTime).toEqual(0);
        expect(audio.listenersAdded).toEqual(true);
        expect(audio.listenersRemoved).not.toEqual(true);
      });
    });
    it("should cancel any existing text or foreground audio", function() {
      var audio2 = fakeAudio();
      var audio3 = fakeAudio();
      var cancelled = false;
      speecher.audio.text = audio2;
      speecher.audio.background = audio3;
      stub(window.speechSynthesis, 'cancel', function() { cancelled = true; });
      speecher.speak_audio("http://sound.com/laugh.mp3");
      expect(audio.listenersAdded).toEqual(true);
      expect(audio.listenersRemoved).not.toEqual(true);
      expect(audio2.pauseCalled).toEqual(true);
      expect(audio2.listenersRemoved).toEqual(true);
      expect(cancelled).toEqual(true);
      expect(audio3.pauseCalled).not.toEqual(true);
      expect(audio3.listenersRemoved).not.toEqual(true);
    });
    it("should skip duplicate audio URL within 1 second", function() {
      speecher.speak_audio("http://sound.com/hello.mp3");
      waitsFor(function() { return audio.playCalled; });
      runs(function() {
        // Reset the fake audio to detect a second play attempt
        audio.playCalled = false;
        speecher.speak_audio("http://sound.com/hello.mp3");
        // The second call should be suppressed by the dedup guard
        expect(audio.playCalled).toEqual(false);
      });
    });
    it("should allow same audio URL after dedup window expires", function() {
      speecher.speak_audio("http://sound.com/hello.mp3");
      waitsFor(function() { return audio.playCalled; });
      runs(function() {
        speecher.last_spoken_audio_time = Date.now() - 1500;
        audio.playCalled = false;
        audio.lastListener = null;
        speecher.speak_audio("http://sound.com/hello.mp3");
      });
      waitsFor(function() { return audio.playCalled; });
      runs(function() {
        expect(audio.playCalled).toEqual(true);
      });
    });
    it("should allow a different audio URL within 1 second", function() {
      speecher.speak_audio("http://sound.com/hello.mp3");
      waitsFor(function() { return audio.playCalled; });
      runs(function() {
        audio.playCalled = false;
        audio.lastListener = null;
        speecher.speak_audio("http://sound.com/goodbye.mp3");
      });
      waitsFor(function() { return audio.playCalled; });
      runs(function() {
        expect(audio.playCalled).toEqual(true);
      });
    });
  });

  describe("speak_background_audio", function() {
    var audio = null;
    beforeEach(function() {
      audio = fakeAudio();
      speecher.sounds = {};
      stub(speecher, 'assert_audio', function() {
        return { audio: audio, speak_id: 1 };
      });
    });
    it("should not error unexpectedly on bad input", function() {
      speecher.speak_background_audio(null);
      expect(speecher.audio.background).toEqual(audio);
      expect(audio.listenersAdded).toEqual(true);
      expect(audio.listenersRemoved).not.toEqual(true);
    });
    it("should trigger audio", function() {
      speecher.speak_background_audio("http://sound.com/boom.mp3");
      waitsFor(function() { return audio.playCalled; });
      runs(function() {
        expect(speecher.audio.background).toEqual(audio);
        expect(audio.pauseCalled).toEqual(true);
        expect(audio.playCalled).toEqual(true);
        expect(audio.listenersAdded).toEqual(true);
        expect(audio.listenersRemoved).not.toEqual(true);
      });
    });
    it("should cancel any existing background audio", function() {
      var audio2 = fakeAudio();
      speecher.audio.background = audio2;
      speecher.speak_background_audio("http://sound.com/laugh.mp3");
      expect(audio.listenersAdded).toEqual(true);
      expect(audio.listenersRemoved).not.toEqual(true);
      expect(audio2.pauseCalled).toEqual(true);
      expect(audio2.listenersRemoved).toEqual(true);
    });

    it("should not cancel text or foreground audio", function() {
      var audio2 = fakeAudio();
      var audio3 = fakeAudio();
      var cancelled = false;
      speecher.audio.text = audio2;
      speecher.audio.background = audio3;
      stub(window.speechSynthesis, 'cancel', function() { cancelled = true; });
      speecher.speak_background_audio("http://sound.com/laugh.mp3");
      expect(audio.listenersAdded).toEqual(true);
      expect(audio.listenersRemoved).not.toEqual(true);
      expect(audio2.pauseCalled).not.toEqual(true);
      expect(audio2.listenersRemoved).not.toEqual(true);
      expect(cancelled).toEqual(false);
      expect(audio3.pauseCalled).toEqual(true);
      expect(audio3.listenersRemoved).toEqual(true);
    });
  });

  describe("speak_collection", function() {
    it("should queue list of foreground audio or text events", function() {
      var called = false;
      stub(speecher, 'next_speak', function() { called = true; });
      speecher.speak_collection([{}, {}]);
      expect(speecher.speaks).not.toEqual(null);
      expect(speecher.speaks.length).toEqual(2);
      expect(called).toEqual(true);
    });
    it("should cancel any foreground audio or text, but not background", function() {
      var fg = fakeAudio();
      var bg = fakeAudio();
      speecher.audio.text = fg;
      speecher.audio.background = bg;
      var called = false;
      stub(speecher, 'next_speak', function() { called = true; });
      speecher.speak_collection([]);
      expect(speecher.audio.text).toEqual(null);
      expect(speecher.audio.background).not.toEqual(null);
      expect(fg.listenersRemoved).toEqual(true);
      expect(bg.listenersRemoved).not.toEqual(true);
    });

    it("should run through the full list of speaks", function() {
      LingoLinq.sync_testing = true;
      speecher.speaks = [];
      speecher.speaking = false;
      speecher.speaking_from_collection = false;
      speecher.sounds = {};

      var audioListeners = {};
      var audio_elem = document.createElement('div');
      audio_elem.loop = false;
      audio_elem.currentTime = 0;
      audio_elem.duration = 10;
      audio_elem.addEventListener = function(event, callback) {
        audioListeners[event] = audioListeners[event] || [];
        audioListeners[event].push(callback);
      };
      audio_elem.removeEventListener = function(event, callback) {
        audioListeners[event] = (audioListeners[event] || []).filter(function(f) { return f !== callback; });
      };
      audio_elem.dispatchEvent = function(ev) {
        (audioListeners[ev.type] || []).forEach(function(cb) { cb(ev); });
      };
      audio_elem.pause = function() { audio_elem.pauseCalled = true; };
      audio_elem.play = function() {
        audio_elem.playCalled = true;
        return RSVP.resolve();
      };
      audio_elem.cloneNode = function() {
        return audio_elem;
      };
      audio_elem.load = function() { };

      stub(speecher, 'assert_audio', function() {
        return { audio: audio_elem, speak_id: 1 };
      });

      var words = [];
      var scope = {};
      window.polyfillSpeechSynthesis(scope);
      speecher.scope = scope;
      stub(scope.speechSynthesis, 'speak', function(u) {
        words.push(u.text);
        u.trigger('end');
      });
      speecher.speak_collection([{text: "halo"}, {sound: "http://sounds.com/cookie.mp3"}, {text: "snow"}]);
      waitsFor(function() { return audio_elem.playCalled; });
      runs(function() {
        expect(words[0]).toEqual('halo');
        expect(speecher.audio.text).toEqual(audio_elem);
        expect(audio_elem.playCalled).toEqual(true);
        audio_elem.dispatchEvent({ type: 'ended' });
      });
      waitsFor(function() { return words.length == 2; });
      runs(function() {
        expect(words).toEqual(['halo', 'snow']);
        expect(speecher.speaks.length).toEqual(0);
      });
    });
  });
  describe("load_beep", function() {
    it("should reject if no beep found", function() {
      var failed = false;
      stub(speecher, 'beep_url', null);
      speecher.load_beep().then(function() { }, function() {
        failed = true;
      });
      waitsFor(function() { return failed; });
      runs();
    });

    it("should perform a lookup if the beep element is found", function() {
      stub(speecher, 'beep_url', 'http://www.pic.com/pic.png');
      stub(persistence, 'find_url', function(url) {
        if(url === 'http://www.pic.com/pic.png') {
          return RSVP.resolve("abc");
        } else {
          return RSVP.reject();
        }
      });
      var resolved = false;
      speecher.load_beep().then(function() {
        resolved = true;
      });
      waitsFor(function() { return resolved; });
      runs(function() {
        expect(speecher.beep_url).toEqual('abc');
      });
    });

  });

  describe('text_direction', function() {
    it('should return the correct value', function() {
      speecher.voiceURI = null;
      speecher.set('voices', [{voiceURI: 'saar', lang: 'ar-SA'}, {voiceURI: 'enus', lang:'en-US'}]);
      expect(speecher.text_direction()).toEqual('ltr');
      speecher.voiceURI = 'saar';
      expect(speecher.text_direction()).toEqual('rtl');
      speecher.voiceURI = 'enus';
      expect(speecher.text_direction()).toEqual('ltr');
    });
  });

  describe("voiceList", function() {
    it('should update based on the list of voices', function() {
      speecher.set('voices', []);
      expect(speecher.get('voiceList')).toEqual([]);
      speecher.set('voices', [
        {lang: 'en_US', voiceURI: 'asdf', name: 'A'},
        {lang: 'en-US', voiceURI: 'qwer', name: 'B'}
      ]);
      expect(speecher.get('voiceList')).toEqual([
        {id: 'asdf', name: 'A (en_US)', system_voice: undefined, addon_voice: undefined, locale: 'en_us', lang: 'en', index: 0},
        {id: 'qwer', name: 'B (en-US)', system_voice: undefined, addon_voice: undefined, locale: 'en_us', lang: 'en', index: 1}
      ]);
    });

    it('should sort results by matching locale, then lange', function() {
      speecher.set('voices', []);
      expect(speecher.get('voiceList')).toEqual([]);
      i18n.langs = i18n.langs || {};
      i18n.langs.preferred = 'en-US';
      speecher.set('voices', [
        {lang: 'en_UK', voiceURI: 'asdf', name: 'A'},
        {lang: 'en-US', voiceURI: 'qwer', name: 'B'},
        {lang: 'es-US', voiceURI: 'zxcv', name: 'C'},
        {lang: 'en-AU', voiceURI: 'sdfg', name: 'D'}
      ]);
      expect(speecher.get('voiceList')).toEqual([
        {id: 'qwer', name: 'B (en-US)', system_voice: undefined, addon_voice: undefined, locale: 'en_us', lang: 'en', index: 1},
        {id: 'asdf', name: 'A (en_UK)', system_voice: undefined, addon_voice: undefined, locale: 'en_uk', lang: 'en', index: 0},
        {id: 'sdfg', name: 'D (en-AU)', system_voice: undefined, addon_voice: undefined, locale: 'en_au', lang: 'en', index: 3},
        {id: 'zxcv', name: 'C (es-US)', system_voice: undefined, addon_voice: undefined, locale: 'es_us', lang: 'es', index: 2},
      ]);
    });
  });

  describe("play_audio", function() {
    var audio_elem = null;
    var make_elem = function() {
      var listeners = {};
      var res = document.createElement('div');
      res.src = 'http://www.example.com/sound.mp3';
      res.cloneNode = function() {
        res.cloned = true;
        return make_elem();
      };
      res.pause = function() {
        res.paused = true;
      };
      res.play = function() {
        res.played = true;
        return RSVP.resolve();
      };
      res.load = function() { };
      res.addEventListener = function(event, callback) {
        listeners[event] = listeners[event] || [];
        listeners[event].push(callback);
      };
      res.removeEventListener = function(event, callback) {
        listeners[event] = (listeners[event] || []).filter(function(f) { return f !== callback; });
      };
      res.dispatchEvent = function(ev) {
        (listeners[ev.type] || []).forEach(function(cb) { cb(ev); });
      };
      res.duration = 10;
      res.currentTime = 0;
      return res;
    };
    beforeEach(function() {
      audio_elem = make_elem();
    });
    it('should clone the element if currently playing', function() {
      audio_elem.lastListener = true;
      var clone = speecher.play_audio(audioRef(audio_elem));
      expect(audio_elem.cloned).toEqual(true); endClonedPlayback(clone);
    });

    it('should progress on end event', function() {
      speecher.play_audio(audioRef(audio_elem));
      var ended = false;
      stub(speecher, 'speak_end_handler', function() {
        ended = true;
      });
      waitsFor(function() { return audio_elem.played; });
      runs(function() {
        audio_elem.dispatchEvent(new window.Event('ended'));
      });
      waitsFor(function() { return ended; });
      runs();
    });

    it('should progress on pause event', function() {
      speecher.play_audio(audioRef(audio_elem));
      var ended = false;
      stub(speecher, 'speak_end_handler', function() {
        ended = true;
      });
      waitsFor(function() { return audio_elem.played; });
      runs(function() {
        audio_elem.dispatchEvent(new window.Event('pause'));
      });
      waitsFor(function() { return ended; });
      runs();
    });

    it('should progress on abort event', function() {
      speecher.play_audio(audioRef(audio_elem));
      var ended = false;
      stub(speecher, 'speak_end_handler', function() {
        ended = true;
      });
      waitsFor(function() { return audio_elem.played; });
      runs(function() {
        audio_elem.dispatchEvent(new window.Event('abort'));
      });
      waitsFor(function() { return ended; });
      runs();
    });

    it('should progress on error event', function() {
      speecher.play_audio(audioRef(audio_elem));
      var ended = false;
      stub(speecher, 'speak_end_handler', function() {
        ended = true;
      });
      waitsFor(function() { return audio_elem.played; });
      runs(function() {
        audio_elem.dispatchEvent(new window.Event('error'));
      });
      waitsFor(function() { return ended; });
      runs();
    });

    it('should progress on failed promise from .play()', function() {
      audio_elem.play = function() {
        audio_elem.played = true;
        return RSVP.reject({});
      };
      speecher.play_audio(audioRef(audio_elem));
      var ended = false;
      stub(speecher, 'speak_end_handler', function() {
        ended = true;
      });
      waitsFor(function() { return audio_elem.played; });
      runs();
      waitsFor(function() { return ended; });
      runs();
    });

    it('should progress on no events, if playback does started but then got stuck', function() {
      audio_elem.duration = 0.1;
      speecher.play_audio(audioRef(audio_elem));
      var ended = false;
      stub(speecher, 'speak_end_handler', function() {
        ended = true;
      });
      waitsFor(function() { return audio_elem.played; });
      runs(function() {
        audio_elem.currentTime = 1;
        var pumps = 0;
        var pump = function() {
          pumps++;
          if (pumps < 8 && !ended) {
            later(pump, 50);
          }
        };
        later(pump, 50);
      });
      waitsFor(function() { return ended; });
      runs();
    });

    it('should progress on no events if playback takes longer than three times the length of the file', function() {
      audio_elem.duration = 0.1;
      speecher.play_audio(audioRef(audio_elem));
      var ended = false;
      stub(speecher, 'speak_end_handler', function() {
        ended = true;
      });
      stub(window, 'keep_going', true);
      waitsFor(function() { return audio_elem.played; });
      runs(function() {
        var go_again = function() {
          if(window.keep_going) {
            audio_elem.currentTime++;
            later(function() {
              go_again();
            }, 25);
          }
        };
        audio_elem.currentTime = 1;
        go_again();
      });
      waitsFor(function() { return ended; });
      runs();
    });

    it('should only progress once, even with repeated events', function() {
      audio_elem.play = function() {
        audio_elem.played = true;
        return RSVP.reject();
      };
      speecher.play_audio(audioRef(audio_elem));
      var ended = false;
      stub(speecher, 'speak_end_handler', function() {
        expect(ended).toEqual(false);
        ended = true;
      });
      waitsFor(function() { return audio_elem.played; });
      runs(function() {
        audio_elem.dispatchEvent(new window.Event('abort'));
      });
      waitsFor(function() { return ended; });
      runs();
    });

    xit('should work with mobile plugin playback mechanism', function() {
      var media = null;
      stub(capabilities, 'installed_app', true);
      stub(capabilities, 'mobile', true);
      stub(window, 'Media', function(url, success, error, status) {
        var _this = this;
        media = _this;
        this.play = function() {
          _this.played = true;
        };
        this.pause = function() {
          _this.paused = true;
        };
        if(!window.Media.MEDIA_PAUSED) { window.Media.MEDIA_PAUSED = 'pause'; }
        if(!window.Media.MEDIA_STOPPED) { window.Media.MEDIA_STOPPED = 'stop'; }
        this.success = success;
        this.error = error;
        this.status = status;
        this.getDuration = function() {
          return 10;
        };
        this.getCurrentPosition = function(success, error) {
          success(1);
        };
      });
      speecher.play_audio(audioRef(audio_elem));
      expect(media).toNotEqual(null);
      var ended = false;
      stub(speecher, 'speak_end_handler', function() {
        ended = true;
      });
      waitsFor(function() { return media && media.played; });
      runs(function() {
        media.status(window.Media.MEDIA_STOPPED);
      });
      waitsFor(function() { return ended; });
      runs();
    });

    xit('should progress on success event from mobile plugin', function() {
      var media = null;
      stub(capabilities, 'installed_app', true);
      stub(capabilities, 'mobile', true);
      stub(window, 'Media', function(url, success, error, status) {
        var _this = this;
        media = _this;
        this.play = function() {
          _this.played = true;
        };
        this.pause = function() {
          _this.paused = true;
        };
        if(!window.Media.MEDIA_PAUSED) { window.Media.MEDIA_PAUSED = 'pause'; }
        if(!window.Media.MEDIA_STOPPED) { window.Media.MEDIA_STOPPED = 'stop'; }
        this.success = success;
        this.error = error;
        this.status = status;
        this.getDuration = function() {
          return 10;
        };
        this.getCurrentPosition = function(success, error) {
          success(1);
        };
      });
      speecher.play_audio(audioRef(audio_elem));
      expect(media).toNotEqual(null);
      var ended = false;
      stub(speecher, 'speak_end_handler', function() {
        ended = true;
      });
      waitsFor(function() { return media && media.played; });
      runs(function() {
        media.status(window.Media.MEDIA_STOPPED);
      });
      waitsFor(function() { return ended; });
      runs();
    });

    xit('should progress on error event from mobile plugin', function() {
      var media = null;
      stub(capabilities, 'installed_app', true);
      stub(capabilities, 'mobile', true);
      stub(window, 'Media', function(url, success, error, status) {
        var _this = this;
        media = _this;
        this.play = function() {
          _this.played = true;
        };
        this.pause = function() {
          _this.paused = true;
        };
        if(!window.Media.MEDIA_PAUSED) { window.Media.MEDIA_PAUSED = 'pause'; }
        if(!window.Media.MEDIA_STOPPED) { window.Media.MEDIA_STOPPED = 'stop'; }
        this.success = success;
        this.error = error;
        this.status = status;
        this.getDuration = function() {
          return 10;
        };
        this.getCurrentPosition = function(success, error) {
          success(1);
        };
      });
      speecher.play_audio(audioRef(audio_elem));
      expect(media).toNotEqual(null);
      var ended = false;
      stub(speecher, 'speak_end_handler', function() {
        ended = true;
      });
      waitsFor(function() { return media && media.played; });
      runs(function() {
        media.error();
      });
      waitsFor(function() { return ended; });
      runs();
    });

    xit('should not progress from audio even when started via mobile plugin', function() {
      var media = null;
      stub(capabilities, 'installed_app', true);
      stub(capabilities, 'mobile', true);
      stub(window, 'Media', function(url, success, error, status) {
        var _this = this;
        media = _this;
        this.play = function() {
          _this.played = true;
        };
        this.pause = function() {
          _this.paused = true;
        };
        if(!window.Media.MEDIA_PAUSED) { window.Media.MEDIA_PAUSED = 'pause'; }
        if(!window.Media.MEDIA_STOPPED) { window.Media.MEDIA_STOPPED = 'stop'; }
        this.success = success;
        this.error = error;
        this.status = status;
        this.getDuration = function() {
          return 10;
        };
        this.getCurrentPosition = function(success, error) {
          success(1);
        };
      });
      speecher.play_audio(audioRef(audio_elem));
      expect(media).toNotEqual(null);
      var ended = false;
      stub(speecher, 'speak_end_handler', function() {
        ended = true;
      });
      waitsFor(function() { return media && media.played; });
      runs(function() {
        audio_elem.dispatchEvent(new window.Event('abort'));
      });
      var not_ended = false;
      later(function() {
        if(!ended) { not_ended = true; }
      }, 500);
      waitsFor(function() { return not_ended; });
      runs();
    });
  });

  // Kept below the baselined lint rows (.eslint-todo is line-anchored).
  describe("refresh_voices", function() {
    var saved = null;
    var savedFields = ['voices', '_built_voices', '_device_voice_count', '_device_voice_key', '_voice_sources',
      'voiceURI', 'voiceLang', 'voice', 'alternate_voiceURI', 'alternate_voiceLang', 'alternate_voice'];
    var deviceVoices = null;
    var synth = null;
    var listenerCount = 0;
    // A speechSynthesis stand-in whose getVoices() is empty until the test fills it,
    // the way Chrome on Android behaves before its speech engine has reported in.
    var fakeSynth = function() {
      var listeners = [];
      return {
        getVoices: function() { return deviceVoices; },
        addEventListener: function(type, fn) { if(type == 'voiceschanged') { listeners.push(fn); listenerCount++; } },
        removeEventListener: function() { },
        fire_voiceschanged: function() {
          listeners.forEach(function(fn) { fn({type: 'voiceschanged'}); });
          if(this.onvoiceschanged) { this.onvoiceschanged({type: 'voiceschanged'}); }
        }
      };
    };
    var ids = function() { return speecher.get('voiceList').map(function(v) { return v.id; }); };
    var google = function() {
      return [
        {voiceURI: 'Google US English', name: 'Google US English', lang: 'en-US'},
        {voiceURI: 'Google español', name: 'Google español', lang: 'es-ES'}
      ];
    };

    beforeEach(function() {
      saved = {};
      savedFields.forEach(function(key) { saved[key] = speecher[key]; });
      speecher.set('voices', []);
      speecher._built_voices = null;
      speecher._device_voice_count = null;
      speecher._device_voice_key = null;
      deviceVoices = [];
      listenerCount = 0;
      synth = fakeSynth();
      speecher.scope = {speechSynthesis: synth};
      // No user, so a voiceschanged does not reach whatever app an earlier test left behind
      stub(speecher, 'appState', null);
    });
    afterEach(function() {
      savedFields.forEach(function(key) {
        if(key == 'voices') { speecher.set('voices', saved.voices); } else { speecher[key] = saved[key]; }
      });
    });

    it('adds device voices that load after the first getVoices call', function() {
      speecher.refresh_voices();
      expect(ids().indexOf('Google US English')).toEqual(-1);
      deviceVoices = [
        {voiceURI: 'Google US English', name: 'Google US English', lang: 'en-US'},
        {voiceURI: 'Google español', name: 'Google español', lang: 'es-ES'}
      ];
      synth.fire_voiceschanged();
      expect(ids()).toContain('Google US English');
      expect(ids()).toContain('Google español');
    });

    it('drops the Default Voice and Low-Quality entries once device voices arrive', function() {
      speecher.refresh_voices();
      deviceVoices = google();
      synth.fire_voiceschanged();
      expect(speecher.get('voices').map(function(v) { return v.voiceURI; })).toEqual(['Google US English', 'Google español']);
    });

    it('keeps the Default Voice entry when the device never reports a voice', function() {
      speecher.refresh_voices();
      synth.fire_voiceschanged();
      expect(speecher.get('voices').filter(function(v) { return v.name == 'Default Voice'; }).length).toEqual(1);
    });

    it('offers the Low-Quality voice once, and only when the device has no voice', function() {
      speecher.refresh_voices();
      speecher.refresh_voices();
      var low = function() { return speecher.get('voices').filter(function(v) { return (v.voiceURI || '').match(/^speak_js:/); }).length; };
      expect(low()).toEqual(1);
      deviceVoices = google();
      speecher.refresh_voices();
      expect(low()).toEqual(0);
    });

    it('does not list the Internet Required cloud voices', function() {
      deviceVoices = google();
      speecher.refresh_voices();
      expect(speecher.get('voices').filter(function(v) { return v.remote_voice || (v.voiceURI || '').match(/^remote:/); })).toEqual([]);
    });

    it('keeps voices the async writers added when device voices arrive', function() {
      speecher.refresh_voices();
      var premium = {voiceURI: 'extra:acap:Ella', name: 'Ella', lang: 'en-US', addon_voice: true};
      speecher.set('voices', [premium].concat(speecher.get('voices')));
      deviceVoices = google();
      synth.fire_voiceschanged();
      expect(speecher.get('voices').map(function(v) { return v.voiceURI; })).toEqual(['extra:acap:Ella', 'Google US English', 'Google español']);
    });

    it('registers one voiceschanged listener however often it runs', function() {
      speecher.refresh_voices();
      speecher.refresh_voices();
      expect(listenerCount).toEqual(1);
    });

    it('keeps the device voices when a later call briefly sees none', function() {
      deviceVoices = google();
      speecher.refresh_voices();
      deviceVoices = [];
      speecher.refresh_voices();
      synth.fire_voiceschanged();
      expect(ids()).toContain('Google US English');
    });

    // A real user record, so update_voice_uri (app/models/user.js) runs as it does in the app
    var signedIn = function(device) {
      var user = LingoLinq.store.createRecord('user');
      stub(speecher, 'appState', {get: function(key) { return key == 'currentUser' ? user : null; }});
      user.set('preferences', {device: device});
      speecher.set_voice(user.get('preferences.device.voice'), user.get('preferences.device.alternate_voice'));
      return user;
    };

    it('applies the saved voice once device voices arrive, not the one matched before them', function() {
      speecher.refresh_voices();
      var user = signedIn({voice: {voice_uris: ['Google US English', 'speak_js:en-us'], volume: 1, pitch: 1}});
      // Before the device voices arrive only the speak.js voice is listed, so that is what gets applied
      expect(speecher.voiceURI).toEqual('speak_js:en-us');
      deviceVoices = google();
      synth.fire_voiceschanged();
      expect(speecher.voiceURI).toEqual('Google US English');
      expect(user.get('preferences.device.voice.voice_uri')).toEqual('Google US English');
    });

    it('applies the saved voice when a later refresh_voices call is the first to see the device voices', function() {
      speecher.refresh_voices();
      signedIn({voice: {voice_uris: ['Google US English'], volume: 1, pitch: 1}});
      deviceVoices = google();
      // components/premium-voices.js calls refresh_voices when it closes
      speecher.refresh_voices();
      expect(speecher.voiceURI).toEqual('Google US English');
      synth.fire_voiceschanged();
      expect(speecher.voiceURI).toEqual('Google US English');
    });

    it('lists the Internet Required cloud voices only when the device has no voice', function() {
      var cloud = function() { return speecher.get('voices').filter(function(v) { return (v.voiceURI || '').match(/^remote:/); }).length; };
      speecher.refresh_voices();
      expect(cloud()).toBeGreaterThan(0);
      deviceVoices = google();
      synth.fire_voiceschanged();
      expect(cloud()).toEqual(0);
    });

    it('keeps speaking with a saved cloud voice on a device with no voice', function() {
      // cloud_voices depends on the browser language, so take the saved voice from its own list
      var cloudURI = speecher.cloud_voices()[0].voiceURI;
      speecher.refresh_voices();
      var user = signedIn({voice: {voice_uris: [cloudURI], volume: 1, pitch: 1}});
      expect(user.get('preferences.device.voice.voice_uri')).toEqual(cloudURI);
      expect(speecher.voiceURI).toEqual(cloudURI);
    });

    it('lists the cloud voices when the only voice is the speech polyfill', function() {
      // vendor/speech/speech.js reports this one voice when the browser has no speech API
      deviceVoices = [{voiceURI: 'voice:speak_js', name: 'Basic computer voice', lang: 'en-US'}];
      speecher.refresh_voices();
      var uris = speecher.get('voices').map(function(v) { return v.voiceURI; });
      expect(uris[0]).toEqual('voice:speak_js');
      expect(uris.filter(function(uri) { return (uri || '').match(/^remote:/); }).length).toBeGreaterThan(0);
      expect(uris.indexOf('')).toEqual(-1);
    });

    it('keeps the saved voices when the device voices briefly shrink', function() {
      var aria = {voiceURI: 'Microsoft Aria Online', name: 'Microsoft Aria Online', lang: 'en-US'};
      deviceVoices = google().concat([aria]);
      speecher.refresh_voices();
      var user = signedIn({
        voice: {voice_uris: ['Microsoft Aria Online', 'Google US English'], volume: 1, pitch: 1},
        alternate_voice: {enabled: true, voice_uri: 'Google español'}
      });
      deviceVoices = [google()[0]];
      synth.fire_voiceschanged();
      deviceVoices = google().concat([aria]);
      synth.fire_voiceschanged();
      expect(user.get('preferences.device.voice.voice_uri')).toEqual('Microsoft Aria Online');
      expect(user.get('preferences.device.alternate_voice.voice_uri')).toEqual('Google español');
      expect(speecher.voiceURI).toEqual('Microsoft Aria Online');
    });

    it('keeps the alternate voice when the device voices change', function() {
      // The alternate voice has no voice_uris history (app/models/user.rb rebuilds it for the main
      // voice only), so its voice_uri is the one stored copy of the user's choice
      deviceVoices = google();
      speecher.refresh_voices();
      var user = signedIn({
        voice: {voice_uris: ['Google US English'], volume: 1, pitch: 1},
        alternate_voice: {enabled: true, voice_uri: 'Google español'}
      });
      expect(speecher.alternate_voiceURI).toEqual('Google español');
      deviceVoices = google().concat([{voiceURI: 'Microsoft Aria Online', name: 'Microsoft Aria Online', lang: 'en-US'}]);
      synth.fire_voiceschanged();
      expect(user.get('preferences.device.alternate_voice.voice_uri')).toEqual('Google español');
      expect(speecher.alternate_voiceURI).toEqual('Google español');
    });
  });
});

// The fake SpeechSynthesisUtterance never fires `end` or `error`, so the app's fallback timer
// (speecher speak_utterance: about 4 s for short text) and its 1 s boundary check stay pending and
// called speak_end_handler during LATER tests (a stray call can satisfy a later test's
// waitsFor(ended)). A real browser ends the utterance when speech is cancelled at teardown; here
// each utterance a test created is marked handled when the test ends, which makes those pending
// callbacks no-ops (speecher.js checks `utterance.handled`). Kept below the baselined lint rows.
var leftoverUtterances = [];
function endLeftoverUtterances() {
  // Also the one speecher itself recorded, for tests that install their own inline fake.
  if (speecher.last_utterance) { leftoverUtterances.push(speecher.last_utterance); }
  leftoverUtterances.forEach(function(u) { u.handled = true; });
  leftoverUtterances = [];
}

// play_audio returns the clone it plays; afterEach's stop() cannot reach it (it is not in
// speecher.audio), and its status poller would call speak_end_handler about 30 s later, during
// some other test. End the clone's playback inside this test instead.
function endClonedPlayback(clone) {
  var ended = false;
  stub(speecher, 'speak_end_handler', function() { ended = true; });
  waitsFor(function() { return clone && clone.played; });
  runs(function() { clone.dispatchEvent(new window.Event('ended')); });
  waitsFor(function() { return ended; });
  runs();
}

/* THE FIRST WORD SPOKEN ON ANDROID STARTS LATE (docs/task-management/2026-11-21_android-first-word-delay.md):
 * speecher.warm_voice loads the person's voice with a silent utterance on a touch before the first word. */
describe('speecher warm_voice', function() {
  var synth, aussie, natives;
  beforeEach(function() {
    aussie = { voiceURI: 'English Australia', name: 'English Australia', lang: 'en-AU' };
    natives = [{ voiceURI: 'Bulgarian Bulgaria', name: 'Bulgarian Bulgaria', lang: 'bg-BG' }, aussie];
    synth = { spoken: [], speaking: false, pending: false, getVoices: function() { return natives; } };
    synth.speak = function(u) { synth.spoken.push(u); };
    // A fake utterance whose events the test fires: fire(u, 'start') is the engine starting it
    var Utterance = function(text) { this.text = text; this.volume = 1; this.listeners = {}; };
    Utterance.prototype.addEventListener = function(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); };
    stub(speecher, 'scope', { speechSynthesis: synth, SpeechSynthesisUtterance: Utterance });
    stub(capabilities, 'system', 'Android');
    stub(speecher, 'appState', null);
    stub(speecher, 'voiceURI', 'English Australia');
    stub(speecher, '_warmed_voice', null);
    stub(speecher, 'alternate_voice', null);
    stub(speecher, 'alternate_voiceURI', null);
    stub(speecher, 'find_voice_by_uri', function(uri) { return uri == 'English Australia' ? aussie : (uri == 'tts:x' ? { voiceURI: 'tts:x' } : null); });
  });

  it('speaks a silent comma in the person\'s device voice on Android', function() {
    expect(speecher.warm_voice()).toEqual(true);
    expect(synth.spoken.length).toEqual(1);
    expect(synth.spoken[0].text).toEqual(',');
    expect(synth.spoken[0].volume).toEqual(0);
    expect(synth.spoken[0].voice).toEqual(aussie);
  });

  function fire(u, type) { (u.listeners[type] || []).forEach(function(fn) { fn({ type: type }); }); }

  it('warms each voice once it has started, and again when the voice changes', function() {
    speecher.warm_voice();
    fire(synth.spoken[0], 'start');
    expect(speecher.warm_voice()).toEqual(false);
    expect(synth.spoken.length).toEqual(1);
    var other = { voiceURI: 'English UK', name: 'English UK', lang: 'en-GB' };
    natives.push(other);
    speecher.find_voice_by_uri = function() { return other; };
    expect(speecher.warm_voice()).toEqual(true);
    expect(synth.spoken.length).toEqual(2);
    expect(synth.spoken[1].voice).toEqual(other);
  });

  it('tries again on the next touch when the warm-up was cancelled before it started', function() {
    // the first touch is a button that speaks nothing: unlock_speech cancels the warm-up on the same tap
    expect(speecher.warm_voice()).toEqual(true);
    fire(synth.spoken[0], 'error');
    expect(speecher._warmed_voice).toEqual(null);
    expect(speecher.warm_voice()).toEqual(true);
    expect(synth.spoken.length).toEqual(2);
  });

  it('warms the alternate voice when buttons speak with it', function() {
    var kiwi = { voiceURI: 'English New Zealand', name: 'English New Zealand', lang: 'en-NZ' };
    natives.push(kiwi);
    speecher.find_voice_by_uri = function(uri) { return uri == 'English New Zealand' ? kiwi : aussie; };
    speecher.alternate_voiceURI = 'English New Zealand';
    speecher.alternate_voice = { enabled: true, for_buttons: true };
    speecher.warm_voice();
    expect(synth.spoken[0].voice).toEqual(kiwi);
    speecher.alternate_voice = { enabled: true, for_buttons: false };
    expect(speecher.button_voice_uri()).toEqual('English Australia');
    speecher.alternate_voice = { enabled: false, for_buttons: true };
    expect(speecher.button_voice_uri()).toEqual('English Australia');
  });

  it('does nothing for the force_default voice, which speak_text names no voice for', function() {
    speecher.voiceURI = 'force_default';
    expect(speecher.warm_voice()).toEqual(false);
    expect(synth.spoken.length).toEqual(0);
  });

  it('does nothing on iOS, where utterance volume is ignored, or on other systems', function() {
    capabilities.system = 'iOS';
    expect(speecher.warm_voice()).toEqual(false);
    capabilities.system = 'Windows';
    expect(speecher.warm_voice()).toEqual(false);
    expect(synth.spoken.length).toEqual(0);
  });

  it('does nothing for a voice speechSynthesis does not speak, or one the device does not list', function() {
    speecher.voiceURI = 'tts:x';
    expect(speecher.warm_voice()).toEqual(false);
    speecher.voiceURI = 'missing';
    expect(speecher.warm_voice()).toEqual(false);
    natives = [];
    speecher.voiceURI = 'English Australia';
    expect(speecher.warm_voice()).toEqual(false);
    expect(synth.spoken.length).toEqual(0);
  });

  it('does not mark the voice warmed when the engine is busy, so a later touch tries again', function() {
    synth.speaking = true;
    expect(speecher.warm_voice()).toEqual(false);
    synth.speaking = false;
    expect(speecher.warm_voice()).toEqual(true);
    expect(synth.spoken.length).toEqual(1);
  });

  it('runs on a pointerdown anywhere on the page once setup has run', function() {
    var calls = 0;
    stub(speecher, 'warm_voice', function() { calls++; });
    speecher.warm_voice_on_touch();
    speecher.warm_voice_on_touch();
    document.body.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true }));
    expect(calls).toEqual(1);
  });
});

// Placed last so the ESLint baseline rows above keep their lines.
describe('speecher speak_audio in a sentence replay', function() {
  var audio = null;
  beforeEach(function() {
    speecher.audio = {};
    speecher.scope = window;
    speecher.sounds = {};
    speecher.last_spoken_audio_url = null;
    speecher.last_spoken_audio_time = 0;
    speecher.speaking_from_collection = null;
    if (!capabilities.output || typeof capabilities.output.set_target !== 'function') {
      capabilities.output = capabilities.output || {};
    }
    stub(capabilities.output, 'set_target', function() { return RSVP.resolve(); });
    audio = fakeAudio();
    stub(speecher, 'assert_audio', function() { return { audio: audio, speak_id: 1 }; });
  });

  afterEach(function() {
    try { speecher.stop('all'); } catch (e) { /* mid-teardown */ }
    speecher.speaking_from_collection = null;
    speecher.audio = {};
    speecher.sounds = {};
  });

  // A sentence replay (a collection) is deliberate, not a double tap. Offline, a tap and the replay play the same
  // device address, so the 1 s check used to swallow the replay's first sound and leave the collection stuck
  // (review of #1422).
  it("should play the same audio URL within 1 second when it is part of a sentence replay", function() {
    speecher.speak_audio("filesystem:http://localhost/persistent/sound/1/hello.mp3");
    waitsFor(function() { return audio.playCalled; });
    runs(function() {
      audio.playCalled = false;
      audio.lastListener = null;
      speecher.speaking_from_collection = 'replay-1';
      speecher.speak_audio("filesystem:http://localhost/persistent/sound/1/hello.mp3", 'text', 'replay-1');
    });
    waitsFor(function() { return audio.playCalled; });
    runs(function() {
      expect(audio.playCalled).toEqual(true);
    });
  });
});

// Own describe, at the end of the file, so the line-anchored lint baseline holds
describe('speecher speak_text in a sentence replay', function() {
  var words;
  beforeEach(function() {
    speecher.appState = app_state;
    speecher.register_services(app_state, null, stashes, null);
    speecher.audio = {};
    speecher.speaks = [];
    speecher.speaking = false;
    speecher.speaking_from_collection = false;
    speecher.last_spoken_text = speecher.speak_pending_text = null;
    speecher.last_spoken_text_time = speecher.speak_pending_time = 0;
    speecher.last_utterance = null;
    capabilities.output = capabilities.output || {};
    stub(capabilities.output, 'set_target', function() { return RSVP.resolve(); });
    words = [];
    var scope = {};
    window.polyfillSpeechSynthesis(scope);
    speecher.scope = scope;
    stub(scope.speechSynthesis, 'speak', function(u) {
      words.push(u.text);
      u.trigger('end');
    });
  });

  afterEach(function() {
    try { speecher.stop('all'); } catch (e) { /* mid-teardown */ }
    speecher.scope = window;
    speecher.speaking_from_collection = null;
    speecher.audio = {};
    speecher.last_utterance = null;
    speecher.last_spoken_text = speecher.speak_pending_text = null;
    speecher.last_spoken_text_time = speecher.speak_pending_time = 0;
  });

  // Tapping "go" and pressing the sentence bar within a second asks for the same text twice. speak_text's
  // duplicate-tap check must not drop the queue's own request: the queue never advanced, so speaking_from_collection
  // stayed set and every later button tap was silent (#1422 fixed the same stall for recorded sounds).
  it("should speak a sentence matching a word just spoken, then let the next button speak", function() {
    // The word was just tapped, and has finished
    speecher.last_spoken_text = speecher.speak_pending_text = 'go';
    speecher.last_spoken_text_time = speecher.speak_pending_time = (new Date()).getTime();
    var next_id = speecher.speak_id;
    speecher.speak_text('go');
    expect(speecher.speak_id).toEqual(next_id); // a duplicate tap is still dropped
    speecher.speak_collection([{text: 'go'}], 'utterance-1');
    waitsFor(function() { return words.length == 1 && !speecher.speaking_from_collection; });
    runs(function() {
      expect(words).toEqual(['go']);
      speecher.speak_text('stop');
    });
    waitsFor(function() { return words.length == 2; });
    runs(function() {
      expect(words).toEqual(['go', 'stop']);
    });
  });

  // A picture button with a blank label adds an entry with nothing to say
  it("should let the next button speak after a sentence that ends with nothing to say", function() {
    speecher.speak_collection([{text: ''}], 'utterance-3');
    speecher.speak_text('stop');
    waitsFor(function() { return words.length == 1; });
    runs(function() {
      expect(words).toEqual(['stop']);
    });
  });

  it("should speak the same word twice in one sentence", function() {
    speecher.speak_collection([{text: 'go'}, {text: 'go'}], 'utterance-2');
    waitsFor(function() { return words.length == 2 && !speecher.speaking_from_collection; });
    runs(function() {
      expect(words).toEqual(['go', 'go']);
    });
  });
});
