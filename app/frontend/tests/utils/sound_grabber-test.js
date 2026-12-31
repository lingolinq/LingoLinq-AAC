import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  waitsFor,
  runs,
  stub
} from 'frontend/tests/helpers/jasmine';
import { fakeRecorder, queryLog, stubNavigatorGetUserMedia, fakeMediaRecorder } from 'frontend/tests/helpers/ember_helper';
import RSVP from 'rsvp';
import contentGrabbers from '../../utils/content_grabbers';
import editManager from '../../utils/edit_manager';
import app_state from '../../utils/app_state';
import modal from '../../utils/modal';
import LingoLinq from '../../app';
import Utils from '../../utils/misc';
import persistence from '../../utils/persistence';
import progress_tracker from '../../utils/progress_tracker';
import EmberObject from '@ember/object';
import { has_live_media, cancel_pending_media, when_media_settled, reset_pending_media } from '../../utils/pending_media';

describe('soundGrabber', function() {
  var soundGrabber;
  var navigator = window.navigator;
  var wav_data_uri = "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

  var controller = null;
  var button = null;
  var recorder = fakeRecorder();

  beforeEach(function() {
    soundGrabber = contentGrabbers.soundGrabber;
    contentGrabbers.unlink();
    var obj = EmberObject.create({
    });
    controller = EmberObject.extend({
      send: function(message) {
        this.sentMessages[message] = arguments;
      },
      model: EmberObject.create({id: '456'})
    }).create({
      'currentUser': EmberObject.create({user_name: 'bob', profile_url: 'http://www.bob.com/bob'}),
      sentMessages: {},
      licenseOptions: [],
      'board': obj
    });
    app_state.set('currentUser', controller.get('currentUser'));
    stub(app_state, 'controller', controller);
    stub(editManager, 'controller', obj);
    button = EmberObject.extend({
      findContentLocally: function() {
        this.foundContentLocally = true;
        return RSVP.resolve(true);
      }
    }).create();
  });

  describe('setup', function() {
    it('should set controller and button attributes', function() {
      var checked = false;
      button.set('sound', {id: 1, check_for_editable_license:function() { checked = true; }});
      stub(button, 'findContentLocally', function() {
        return RSVP.resolve();
      });
      soundGrabber.setup(button, controller);
      waitsFor(function() { return checked; });
      runs(function() {
        expect(soundGrabber.controller).toEqual(controller);
        expect(soundGrabber.button).toEqual(button);
      });
    });
  });

  describe('clearing', function() {
    it('should clear uploaded or recorded sounds properly', function() {
      soundGrabber.setup(button, controller);
      controller.set('sound_preview', {});
      soundGrabber.clear_sound_work();
      expect(controller.get('sound_preview')).toEqual(null);

      var mr = fakeRecorder();
      mr.state = 'recording';
      controller.set('sound_recording', {media_recorder: mr});
      soundGrabber.clear();
      expect(mr.stopped).toEqual(true);
      expect(controller.get('sound_recording').recording).toEqual(false);
    });
  });

  describe('license tracking', function() {
    it('should return correctly license type when set, defaulting to private', function() {
      soundGrabber.setup(button, controller);
      expect(controller.get('sound_preview.license')).toEqual(undefined);
      controller.set('sound_preview', {});
      expect(controller.get('sound_preview.license.type')).toEqual('private');
      controller.set('sound_preview', {license: {type: 'abc'}});
      expect(controller.get('sound_preview.license.type')).toEqual('abc');
    });
    it('should set default license settings on sound_preview when it changes', function() {
      soundGrabber.setup(button, controller);
      expect(controller.get('sound_preview')).toEqual(undefined);
      controller.set('sound_preview', {});
      expect(controller.get('sound_preview.license.author_name')).toEqual('bob');
      expect(controller.get('sound_preview.license.author_url')).toMatch(/\/bob$/);
    });
  });

  describe('file selection', function() {
    it('should set data from the provided file on the controller', function() {
      soundGrabber.setup(button, controller);
      var file = new window.Blob([0], {type: 'audio/wav'});
      file.name = "bob.wav";
      soundGrabber.file_selected(file);
      waitsFor(function() { return controller.get('sound_preview'); });
      runs(function() {
        expect(controller.get('sound_preview.name')).toEqual('bob.wav');
        expect(controller.get('sound_preview.url')).toEqual('data:audio/wav;base64,MA==');
      });
    });
  });

  describe('recording sound', function() {
    beforeEach(function() {
      stub(window, 'MediaRecorder', function(stream) {
        return fakeMediaRecorder(stream);
      });
    });

    it('should initialize recording process', function() {
      soundGrabber.setup(button, controller);
      var called = false;
      stubNavigatorGetUserMedia({
        onLegacyCall: function(args) {
          called = args.audio === true;
        }
      });
      soundGrabber.record_sound();
      // Wait for the whole async setup (stream_ready builds the MediaRecorder), not just the
      // getUserMedia call, so it cannot run after this test restores the MediaRecorder stub.
      waitsFor(function() { return called && controller.get('sound_recording.media_recorder'); });
      runs(function() {
        expect(called).toEqual(true);
        expect(!!controller.get('sound_recording.media_recorder')).toEqual(true);
      });
    });
    it('should toggle recording on and off', function() {
      soundGrabber.setup(button, controller);
      var mr = fakeRecorder();
      mr.state = 'recording';
      controller.set('sound_recording', {media_recorder: mr, recording: true});

      soundGrabber.toggle_recording_sound('stop');
      expect(mr.stopped).toEqual(true);
      expect(mr.started).not.toEqual(true);
      expect(controller.get('sound_recording').recording).toEqual(false);
      mr.state = 'inactive';

      soundGrabber.toggle_recording_sound('start');
      waitsFor(function() { return mr.started; });
      runs(function() {
        expect(mr.started).toEqual(true);
        expect(controller.get('sound_recording').recording).toEqual(true);
      });
    });

    it('should trigger the native recording if possible on toggle_recording_sound', function() {
      soundGrabber.setup(button, controller);
      var mr = fakeRecorder();
      mr.state = 'recording';
      controller.set('sound_recording', null);

      var called = false;
      stub(soundGrabber, 'native_record_sound', function() {
        called = true;
      });
      stub(contentGrabbers, 'capture_types', function() {
        return {audio: true};
      });
      navigator.getUserMedia = undefined;
      if (navigator.mediaDevices) {
        navigator.mediaDevices.getUserMedia = undefined;
      }
      stub(navigator, 'device', {
        capture: {
          captureAudio: function() { }
        }
      });

      soundGrabber.toggle_recording_sound('start');
      waitsFor(function() { return called; });
      runs();
    });

    it('should set data on the controller when recording is finished', function() {
      function MR2(stream) {
        this.stream = stream;
        var events = {};
        this.addEventListener = function(key, callback) {
          events[key] = callback;
        };
        this.trigger = function(key, data) {
          if(events[key]) {
            events[key](data);
          }
        };
      }
      var stash = window.MediaRecorder;
      window.MediaRecorder = MR2;
      soundGrabber.setup(button, controller);

      var stream = fakeRecorder();
      stubNavigatorGetUserMedia({ stream: stream });
      soundGrabber.record_sound();

      waitsFor(function() { return controller.get('sound_recording.media_recorder'); });
      runs(function() {
        var mr = controller.get('sound_recording.media_recorder');
        expect(mr.stream).toEqual(stream);
        expect(controller.get('sound_recording.stream')).toEqual(stream);

        var blob = new window.Blob([0], {type: 'audio/webm'});
        mr.trigger('dataavailable', {data: blob});
        expect(controller.get('sound_recording.blob')).toEqual(blob);

        mr.trigger('recordingdone');
      });
      waitsFor(function() { return controller.get('sound_preview'); });
      runs(function() {
        expect(controller.get('sound_preview.url')).toEqual("data:audio/webm;base64,MA==");
        expect(controller.get('sound_preview.name')).toEqual("Recorded sound");
        window.MediaRecorder = stash;
      });
    });
  });

  describe('save_pending', function() {
    it('should save image_preview if defined');
    it('should save image license settings only if changed');
  });

  describe('applying provided sound', function() {
    it('should do nothing if there isn\'t a sound_preview', function() {
      soundGrabber.select_sound_preview();
      expect((queryLog[queryLog.length - 1] || {}).method).not.toEqual('POST');
    });
    it('should create a new sound record correctly', function() {
      soundGrabber.setup(button, controller);
      controller.set('sound_preview', {url: '/beep.mp3'});
      var button_set = false;
      stub(editManager, 'change_button', function(id, args) {
        if(id == '456' && args.sound_id == '123') { button_set = true; }
      });
      queryLog.defineFixture({
        method: 'POST',
        type: 'sound',
        compare: function(s) { return s.get('url') == '/beep.mp3'; },
        response: RSVP.resolve({sound: {id: '123', url: '/beep.mp3'}})
      });
      soundGrabber.select_sound_preview();
      waitsFor(function() { return controller.get('model.sound'); });
      runs(function() {
        expect(controller.get('model.sound.id')).toEqual('123');
        expect(controller.get('model.sound.url')).toEqual('/beep.mp3');
        expect(button_set).toEqual(true);
        expect(controller.get('sound_preview')).toEqual(null);
      });
    });

    it('should use license provided on preview if specified', function() {
      soundGrabber.setup(button, controller);
      controller.set('sound_preview', {url: '/beep.mp3', license: {type: 'Cool', author_name: 'Bob'}});
      var correct_license = false;
      stub(editManager, 'change_button', function(id, args) { });
      queryLog.defineFixture({
        method: 'POST',
        type: 'sound',
        compare: function(s) {
          correct_license = s.get('license.type') == 'Cool' && s.get('license.author_name') == "Bob";
          return s.get('url') == '/beep.mp3';
        },
        response: RSVP.resolve({sound: {id: '123', url: '/beep.mp3'}})
      });
      soundGrabber.select_sound_preview();
      waitsFor(function() { return correct_license; });
      runs();
    });
    it('should use license defined by user if none specified on the preview', function() {
      soundGrabber.setup(button, controller);
      controller.set('sound_preview', {url: '/beep.mp3'});
      var correct_license = false;
      stub(editManager, 'change_button', function(id, args) { });
      queryLog.defineFixture({
        method: 'POST',
        type: 'sound',
        compare: function(s) {
          correct_license = s.get('license.type') == 'private' && s.get('license.author_name') == 'bob';
          return s.get('url') == '/beep.mp3';
        },
        response: RSVP.resolve({sound: {id: '123', url: '/beep.mp3'}})
      });
      soundGrabber.select_sound_preview();
      waitsFor(function() { return correct_license; });
      runs();
    });

    it('should take the preview as an argument if specified', function() {
      var sound = null;
      stub(contentGrabbers, 'save_record', function(s) {
        sound = s;
        return RSVP.resolve(EmberObject.create());
      });
      soundGrabber.select_sound_preview({
        url: wav_data_uri,
        name: "sound.wav",
        transcription: 'hello my friend'
      });
      waitsFor(function() { return sound; });
      runs(function() {
        expect(sound.get('url')).toEqual(wav_data_uri);
        expect(sound.get('name')).toEqual('sound.wav');
        expect(sound.get('transcription')).toEqual('hello my friend');
        expect(sound.get('duration')).toEqual(0.000023);
        expect(sound.get('license')).toEqual({copyright_notice_url: null});
      });
    });

    it('should include the transcription if defined', function() {
      var sound = null;
      stub(contentGrabbers, 'save_record', function(s) {
        sound = s;
        return RSVP.resolve(EmberObject.create());
      });
      soundGrabber.select_sound_preview({
        url: wav_data_uri,
        name: "sound.wav",
        transcription: 'hello my friend'
      });
      waitsFor(function() { return sound; });
      runs(function() {
        expect(sound.get('url')).toEqual(wav_data_uri);
        expect(sound.get('name')).toEqual('sound.wav');
        expect(sound.get('transcription')).toEqual('hello my friend');
        expect(sound.get('duration')).toEqual(0.000023);
        expect(sound.get('license')).toEqual({copyright_notice_url: null});
      });
    });
  });

  describe('recording language', function() {
    beforeEach(function() {
      app_state.set('vocalization_locale', null);
    });
    afterEach(function() {
      app_state.set('vocalization_locale', null);
    });

    var saved_sound = function() {
      var res = {sound: null};
      stub(editManager, 'change_button', function() { });
      stub(contentGrabbers, 'save_record', function(s) {
        res.sound = s;
        return RSVP.resolve(EmberObject.create({check_transcription: function() { }}));
      });
      return res;
    };

    it('should send the board\'s speaking language with a new recording', function() {
      var res = saved_sound();
      controller.set('board', EmberObject.create({locale: 'en', translations: {current_vocalization: 'es_US'}}));
      soundGrabber.setup(button, controller);
      soundGrabber.select_sound_preview({url: wav_data_uri, name: "sound.wav"});
      waitsFor(function() { return res.sound; });
      runs(function() {
        expect(res.sound.get('locale')).toEqual('es_US');
      });
    });

    it('should prefer the speaking language chosen for the session', function() {
      var res = saved_sound();
      app_state.set('vocalization_locale', 'fr_CA');
      controller.set('board', EmberObject.create({locale: 'en', translations: {current_vocalization: 'es_US'}}));
      soundGrabber.setup(button, controller);
      soundGrabber.select_sound_preview({url: wav_data_uri, name: "sound.wav"});
      waitsFor(function() { return res.sound; });
      runs(function() {
        expect(res.sound.get('locale')).toEqual('fr_CA');
      });
    });

    it('should fall back to the board locale', function() {
      var res = saved_sound();
      controller.set('board', EmberObject.create({locale: 'fr'}));
      soundGrabber.setup(button, controller);
      soundGrabber.select_sound_preview({url: wav_data_uri, name: "sound.wav"});
      waitsFor(function() { return res.sound; });
      runs(function() {
        expect(res.sound.get('locale')).toEqual('fr');
      });
    });

    it('should leave the language out when there is no board', function() {
      var res = saved_sound();
      controller.set('board', null);
      soundGrabber.setup(button, controller);
      soundGrabber.select_sound_preview({url: wav_data_uri, name: "sound.wav"});
      waitsFor(function() { return res.sound; });
      runs(function() {
        expect(res.sound.get('locale')).toEqual(undefined);
      });
    });
  });

  describe('pending_sound on the button the sound started from', function() {
    var model, save, changes, settledResult, uploadStarted;
    var startSound = function() {
      model = EmberObject.create({id: '456', findContentLocally: function() { return RSVP.resolve(true); }});
      controller.set('model', model);
      soundGrabber.setup(model, controller);
      save = RSVP.defer();
      changes = [];
      settledResult = null;
      uploadStarted = false;
      stub(contentGrabbers, 'save_record', function() { uploadStarted = true; return save.promise; });
      stub(editManager, 'change_button', function(id, args) { changes.push({id: id, sound_id: args.sound_id}); });
      var state = {done: false, result: undefined};
      soundGrabber.select_sound_preview({url: wav_data_uri, name: 'test.wav'}).then(function(res) {
        state.done = true; state.result = res;
      }, function() { state.done = true; });
      return state;
    };
    var savedSound = function() {
      return EmberObject.create({id: '123', url: 'https://example.com/test.wav', check_transcription: function() { }, check_for_editable_license: function() { }});
    };

    afterEach(function() {
      reset_pending_media();
    });

    it('should hold Save while the sound uploads and release it once applied', function() {
      var state = startSound();
      expect(model.get('pending_sound')).toEqual(true);
      expect(has_live_media()).toEqual(true);
      when_media_settled().then(function(res) { settledResult = res; });
      save.resolve(savedSound());
      waitsFor(function() { return state.done && settledResult; });
      runs(function() {
        expect(changes).toEqual([{id: '456', sound_id: '123'}]);
        expect(model.get('pending_sound')).toEqual(false);
        expect(settledResult.landed).toEqual(1);
        expect(state.result).toEqual({url: 'https://example.com/test.wav', id: '123'});
      });
    });

    it('should apply the sound and clear pending_sound when settings closed first', function() {
      var state = startSound();
      controller.destroy();
      save.resolve(savedSound());
      waitsFor(function() { return state.done; });
      runs(function() {
        expect(changes).toEqual([{id: '456', sound_id: '123'}]);
        expect(model.get('pending_sound')).toEqual(false);
      });
    });

    it('should leave the next button alone when settings moved on before the sound saved', function() {
      var state = startSound();
      var nextModel = EmberObject.create({id: '789', findContentLocally: function() { return RSVP.resolve(true); }});
      var nextController = EmberObject.create({model: nextModel, sound_preview: {url: 'https://example.com/test-next.wav'}});
      soundGrabber.setup(nextModel, nextController);
      save.resolve(savedSound());
      waitsFor(function() { return state.done; });
      runs(function() {
        expect(changes).toEqual([{id: '456', sound_id: '123'}]);
        expect(nextModel.get('sound')).toEqual(undefined);
        expect(nextController.get('sound_preview.url')).toEqual('https://example.com/test-next.wav');
        expect(model.get('pending_sound')).toEqual(false);
      });
    });

    it('should not hand a board button\'s sound to a recorder that took over the grabber', function() {
      var state = startSound();
      var recorder = EmberObject.create({model: {}});
      soundGrabber.setup(null, recorder);
      save.resolve(savedSound());
      waitsFor(function() { return state.done; });
      runs(function() {
        expect(recorder.get('model.sound')).toEqual(undefined);
        expect(changes).toEqual([{id: '456', sound_id: '123'}]);
      });
    });

    it('should not apply a sound whose upload was cancelled', function() {
      var state = startSound();
      cancel_pending_media();
      save.resolve(savedSound());
      waitsFor(function() { return state.done; });
      runs(function() {
        expect(changes.length).toEqual(0);
        expect(model.get('sound_id')).toEqual(undefined);
      });
    });

    // #1399 section 6: the failure is the app's error toast naming the button, exactly as typed.
    it('should name the button in the in-app message when its sound does not upload', function() {
      var messages = [], blocked = false;
      stub(window, 'alert', function() { blocked = true; });
      stub(modal, 'error', function(msg) { messages.push(msg); });
      var state = startSound();
      model.set('label', "don't");
      waitsFor(function() { return uploadStarted; });
      runs(function() { save.reject({error: 'test failure'}); });
      waitsFor(function() { return state.done; });
      runs(function() {
        expect(messages).toEqual(["The new sound for \"don't\" did not upload, so the button was not changed."]);
        expect(blocked).toEqual(false);
      });
    });

    it('should say nothing was changed when a sound with no button does not upload', function() {
      var messages = [];
      stub(window, 'alert', function() { });
      stub(modal, 'error', function(msg) { messages.push(msg); });
      model = EmberObject.create({id: '456', findContentLocally: function() { return RSVP.resolve(true); }});
      controller.set('model', model);
      soundGrabber.setup(null, controller);
      save = RSVP.defer();
      uploadStarted = false;
      stub(contentGrabbers, 'save_record', function() { uploadStarted = true; return save.promise; });
      var done = false;
      soundGrabber.select_sound_preview({url: wav_data_uri, name: 'test.wav'}).then(function() { done = true; }, function() { done = true; });
      waitsFor(function() { return uploadStarted; });
      runs(function() { save.reject({error: 'test failure'}); });
      waitsFor(function() { return done; });
      runs(function() {
        expect(messages).toEqual(["The new sound did not upload, so nothing was changed."]);
      });
    });

    it('should report a failed upload and still resolve for the recorder', function() {
      stub(window, 'alert', function() { });
      var state = startSound();
      when_media_settled().then(function(res) { settledResult = res; });
      // Reject only once the upload has started: the duration check runs first, and a rejection
      // nothing listens to yet is reported as unhandled.
      waitsFor(function() { return uploadStarted; });
      runs(function() { save.reject({error: 'test failure'}); });
      waitsFor(function() { return state.done && settledResult; });
      runs(function() {
        expect(changes.length).toEqual(0);
        expect(model.get('pending_sound')).toEqual(false);
        expect(settledResult.failed).toEqual(1);
        expect(state.result).toEqual(undefined);
      });
    });
  });

  describe("play_audio", function() {
    it('should toggle playing correctly', function() {
      var callbacks = {};
      var elem = {
        addEventListener: function(event, callback) {
          callbacks[event] = callback;
        },
        currentTime: 0,
        paused: false,
        pause: function() {
          elem.paused = true;
          if(callbacks['paused']) { callbacks['paused'](); }
        },
        play: function() {
          elem.paused = false;
          elem.currentTime = 5;
          setTimeout(function() {
            if(!elem.paused) {
              elem.paused = true;
              if(callbacks['ended']) {
                callbacks['ended']();
              }
            }
          }, 50);
        }
      };
      stub(soundGrabber, 'find_element', function(id) {
        expect(id).toEqual('bacon');
        return elem;
      });
      var sound = EmberObject.create({id: 'bacon'});
      soundGrabber.play_audio(sound);
      expect(sound.get('playing')).toEqual(true);
      expect(elem.currentTime).toEqual(5);
      expect(elem.paused).toEqual(false);
      soundGrabber.play_audio(sound);
      expect(sound.get('playing')).toEqual(false);
      expect(elem.paused).toEqual(true);
      soundGrabber.play_audio(sound);
      expect(sound.get('playing')).toEqual(true);
      expect(elem.currentTime).toEqual(5);
      expect(elem.paused).toEqual(false);
      waitsFor(function() { return elem.paused; });
      runs(function() {
        expect(sound.get('playing')).toEqual(false);
      });
    });

    it('should not error when element not found', function() {
      soundGrabber.play_audio(EmberObject.create({id: 'asdf'}));
      expect(1).toEqual(1);
    });
  });

  describe("recording_selected", function() {
    it('should error on unrecognized type', function() {
      var message = null;
      stub(modal, 'error', function(m) {
        message = m;
      });
      soundGrabber.recording_selected({type: 'asdf', name: 'bacon'});
      waitsFor(function() { return message; });
      runs(function() {
        expect(message).toEqual("The file you uploaded doesn't appear to be a valid audio or zip file");
      });
    });

    it('should read the sound file', function() {
      var f = {type: 'audio/mp3'};
      var read = false;
      stub(contentGrabbers, 'read_file', function(file) {
        read = true;
        expect(file).toEqual(f);
        return RSVP.reject();
      });
      soundGrabber.recording_selected(f);
      waitsFor(function() { return read; });
      runs();
    });

    it('should call select_sound_preview on the read file', function() {
      var f = {type: 'audio/mp3', name: 'sound.mp3'};
      var read = false;
      var selected = false;
      var loading = false;
      soundGrabber.recordings_controller = EmberObject.create({upload_status: 'bacon'});
      stub(soundGrabber.recordings_controller, 'load_recordings', function() {
        loading = true;
      });
      stub(soundGrabber, 'select_sound_preview', function(opts) {
        selected = true;
        expect(opts).toEqual({
          url: 'asdf',
          name: 'sound.mp3'
        });
        return RSVP.resolve();
      });
      stub(contentGrabbers, 'read_file', function(file) {
        read = true;
        expect(file).toEqual(f);
        return RSVP.resolve({
          target: {
            result: "asdf"
          }
        });
      });
      soundGrabber.recording_selected(f);
      waitsFor(function() { return read && selected && loading; });
      runs(function() {
        expect(soundGrabber.recordings_controller.get('upload_status')).toEqual(null);
      });
    });

    it('should handle errors correctly on sound upload', function() {
      var f = {type: 'audio/mp3', name: 'sound.mp3'};
      var read = false;
      var selected = false;
      var message = null;
      stub(modal, 'error', function(m) {
        message = m;
      });
      stub(soundGrabber, 'select_sound_preview', function(opts) {
        selected = true;
        expect(opts).toEqual({
          url: 'asdf',
          name: 'sound.mp3'
        });
        return RSVP.reject();
      });
      stub(contentGrabbers, 'read_file', function(file) {
        read = true;
        expect(file).toEqual(f);
        return RSVP.resolve({
          target: {
            result: "asdf"
          }
        });
      });
      soundGrabber.recording_selected(f);
      waitsFor(function() { return read && selected; });
      runs(function() {
        expect(message).toEqual('Upload failed');
      });
    });

    it('should call upload_for_processing for zips', function() {
      var f = {type: 'application/zip', name: 'something.zip'};
      var view = null;
      stub(modal, 'open', function(v) {
        view = v;
      });
      var called = false;
      stub(contentGrabbers, 'upload_for_processing', function(file, url, opts, progressor) {
        called = true;
        expect(file).toEqual(f);
        expect(url).toEqual('/api/v1/sounds/imports');
        expect(opts).toEqual({});
        expect(progressor).not.toEqual(null);
        return RSVP.reject();
      });
      soundGrabber.recording_selected(f);
      waitsFor(function() { return called && view; });
      runs(function() {
        expect(view).toEqual('importing-recordings');
      });
    });

    it('should succeed correctly on zip uploads', function() {
      var f = {type: 'application/zip', name: 'something.zip'};
      var view = null;
      stub(modal, 'open', function(v) { view = v; });
      var message = null;
      stub(modal, 'success', function(m) { message = m; });
      soundGrabber.recordings_controller = EmberObject.create();
      var loading = false;
      stub(soundGrabber.recordings_controller, 'load_recordings', function() {
        loading = true;
      });
      var called = false;
      stub(contentGrabbers, 'upload_for_processing', function(file, url, opts, progressor) {
        called = true;
        expect(file).toEqual(f);
        expect(url).toEqual('/api/v1/sounds/imports');
        expect(opts).toEqual({});
        expect(progressor).not.toEqual(null);
        return RSVP.resolve();
      });
      soundGrabber.recording_selected(f);
      waitsFor(function() { return called && loading; });
      runs(function() {
        expect(view).toEqual('importing-recordings');
        expect(message).toEqual('Your recordings have been imported or updated!');
      });
    });
  });

  describe('recording_selected on a person\'s recordings page', function() {
    var wav = {type: 'audio/wav', name: 'hello.wav'};
    var zip = {type: 'application/zip', name: 'something.zip'};
    var page, created, reloads, messages;
    var person = function(id, permissions) {
      return EmberObject.create({id: id, permissions: permissions || {supervise: true, edit: true}});
    };
    // Follows the upload to the attributes of the sound that is created, not just to the next call.
    var watch_saves = function() {
      stub(contentGrabbers, 'read_file', function() { return RSVP.resolve({target: {result: wav_data_uri}}); });
      stub(LingoLinq.store, 'createRecord', function(type, attrs) { return EmberObject.create(attrs); });
      stub(contentGrabbers, 'save_record', function(sound) {
        created.push(sound);
        return RSVP.resolve(EmberObject.create({id: '9', url: 'https://example.com/hello.wav', check_transcription: function() { }}));
      });
    };

    beforeEach(function() {
      created = [];
      reloads = 0;
      messages = [];
      page = EmberObject.create({model: person('1_10'), load_recordings: function() { reloads++; }});
      soundGrabber.recordings_controller = page;
      app_state.set('currentUser', EmberObject.create({id: 'self', _actual_id: '1_99'}));
      stub(modal, 'error', function(m) { messages.push(m); });
    });

    afterEach(function() {
      soundGrabber.recordings_controller = null;
    });

    it('should save an audio file to the person whose page it is', function() {
      watch_saves();
      soundGrabber.recording_selected(wav);
      waitsFor(function() { return reloads; });
      runs(function() {
        expect(created.length).toEqual(1);
        expect(created[0].get('user_id')).toEqual('1_10');
        expect(created[0].get('name')).toEqual('hello.wav');
        expect(created[0].get('license')).not.toEqual(undefined);
        expect(page.get('upload_status')).toEqual(null);
      });
    });

    it('should ignore a recorder left over from someone else\'s page', function() {
      watch_saves();
      controller.set('user_id', '1_20');
      controller.set('board', EmberObject.create({locale: 'es'}));
      soundGrabber.setup(null, controller);
      soundGrabber.recording_selected(wav);
      waitsFor(function() { return reloads; });
      runs(function() {
        expect(created.length).toEqual(1);
        expect(created[0].get('user_id')).toEqual('1_10');
        expect(created[0].get('locale')).toEqual(undefined);
        expect(controller.get('model.sound')).toEqual(undefined);
        expect(controller.get('model.pending_sound')).toEqual(undefined);
      });
    });

    it('should not touch a button whose settings used the grabber last', function() {
      watch_saves();
      var changes = 0;
      stub(editManager, 'change_button', function() { changes++; });
      var model = EmberObject.create({id: '456', findContentLocally: function() { return RSVP.resolve(true); }});
      controller.set('model', model);
      soundGrabber.setup(model, controller);
      soundGrabber.recording_selected(wav);
      waitsFor(function() { return reloads; });
      runs(function() {
        expect(created.length).toEqual(1);
        expect(changes).toEqual(0);
        expect(model.get('sound')).toEqual(undefined);
        expect(has_live_media()).toEqual(false);
      });
    });

    it('should keep the person whose page it was when the file was picked', function() {
      watch_saves();
      var read = RSVP.defer();
      stub(contentGrabbers, 'read_file', function() { return read.promise; });
      soundGrabber.recording_selected(wav);
      page.set('model', person('1_20'));
      read.resolve({target: {result: wav_data_uri}});
      waitsFor(function() { return created.length; });
      runs(function() {
        expect(created[0].get('user_id')).toEqual('1_10');
      });
    });

    it('should save to the signed-in person on their own page', function() {
      watch_saves();
      page.set('model', EmberObject.create({id: 'self', _actual_id: '1_99', permissions: {supervise: true, edit: true}}));
      soundGrabber.recording_selected(wav);
      waitsFor(function() { return created.length; });
      runs(function() {
        expect(created[0].get('user_id')).toEqual('1_99');
      });
    });

    it('should name no one, never "self", when the signed-in person\'s id is not known', function() {
      watch_saves();
      controller.set('user_id', '1_20');
      soundGrabber.setup(null, controller);
      page.set('model', EmberObject.create({id: 'self', permissions: {supervise: true, edit: true}}));
      soundGrabber.recording_selected(wav);
      waitsFor(function() { return created.length; });
      runs(function() {
        expect(created[0].get('user_id')).toEqual(undefined);
      });
    });

    it('should let a view-only supporter upload audio to the person', function() {
      watch_saves();
      page.set('model', person('1_10', {supervise: true, edit: false}));
      soundGrabber.recording_selected(wav);
      waitsFor(function() { return created.length; });
      runs(function() {
        expect(created[0].get('user_id')).toEqual('1_10');
        expect(messages).toEqual([]);
      });
    });

    it('should import a zip for the person whose page it is', function() {
      var params = null;
      stub(modal, 'open', function() { });
      stub(modal, 'success', function() { });
      stub(contentGrabbers, 'upload_for_processing', function(file, url, opts) {
        params = opts;
        return RSVP.resolve();
      });
      soundGrabber.recording_selected(zip);
      waitsFor(function() { return reloads; });
      runs(function() {
        expect(params).toEqual({user_id: '1_10'});
      });
    });

    it('should refuse a zip for someone the supporter cannot edit, without opening the import', function() {
      page.set('model', person('1_10', {supervise: true, edit: false}));
      var opened = 0, uploads = 0;
      stub(modal, 'open', function() { opened++; });
      stub(contentGrabbers, 'upload_for_processing', function() { uploads++; return RSVP.reject(); });
      soundGrabber.recording_selected(zip);
      expect(opened).toEqual(0);
      expect(uploads).toEqual(0);
      expect(messages).toEqual(["You need permission to edit this person's account to import a zip file for them."]);
    });

    it('should close the import and say so when the zip is refused or does not upload', function() {
      var closed = 0;
      stub(modal, 'open', function() { });
      stub(modal, 'is_open', function(name) { return name == 'importing-recordings'; });
      stub(modal, 'close', function() { closed++; });
      stub(contentGrabbers, 'upload_for_processing', function() { return RSVP.reject({error: 'upload failed'}); });
      soundGrabber.recording_selected(zip);
      waitsFor(function() { return messages.length; });
      runs(function() {
        expect(closed).toEqual(1);
        expect(messages).toEqual(['Upload failed']);
      });
    });

    // The person closed the import, so its own failure text is off screen, and may have another dialog open.
    it('should say a dismissed import failed without closing another dialog', function() {
      var closed = 0;
      stub(modal, 'open', function() { });
      stub(modal, 'is_open', function(name) { return !name || name == 'batch-recording'; });
      stub(modal, 'close', function() { closed++; });
      stub(contentGrabbers, 'upload_for_processing', function(file, url, opts, progressor) {
        progressor.set('status', {errored: true});
        return RSVP.reject({error: 'processing failed'});
      });
      soundGrabber.recording_selected(zip);
      waitsFor(function() { return messages.length; });
      runs(function() {
        expect(closed).toEqual(0);
        expect(messages).toEqual(['Upload failed']);
      });
    });

    it('should leave the import open when it is already showing that the import failed', function() {
      var closed = 0, handled = false;
      stub(modal, 'open', function() { });
      stub(modal, 'is_open', function() { return true; });
      stub(modal, 'close', function() { closed++; });
      stub(contentGrabbers, 'upload_for_processing', function(file, url, opts, progressor) {
        progressor.set('status', {errored: true});
        var res = RSVP.reject({error: 'processing failed'});
        res.then(null, function() { setTimeout(function() { handled = true; }, 10); });
        return res;
      });
      soundGrabber.recording_selected(zip);
      waitsFor(function() { return handled; });
      runs(function() {
        expect(closed).toEqual(0);
        expect(messages).toEqual([]);
      });
    });
  });

  describe('how an upload on the recordings page ends', function() {
    var zip = {type: 'application/zip', name: 'something.zip'};
    var input, closed, messages, open_dialog, upload;

    beforeEach(function() {
      closed = 0;
      messages = [];
      open_dialog = 'importing-recordings';
      upload = RSVP.defer();
      // stands in for the page's file input: a script can only blank a real one, so its value could not be checked
      input = document.createElement('input');
      input.id = 'recording_upload';
      input.value = 'something.zip';
      document.body.appendChild(input);
      soundGrabber.recordings_controller = EmberObject.create({
        model: EmberObject.create({id: '1_10', permissions: {supervise: true, edit: true}}),
        load_recordings: function() { }
      });
      stub(modal, 'open', function() { });
      stub(modal, 'is_open', function(name) { return name ? name == open_dialog : !!open_dialog; });
      stub(modal, 'close', function() { closed++; });
      stub(modal, 'error', function(m) { messages.push(m); });
      stub(modal, 'success', function(m) { messages.push(m); });
    });

    afterEach(function() {
      input.remove();
      soundGrabber.recordings_controller = null;
    });

    it('should leave another dialog open when an import that was closed finishes', function() {
      stub(contentGrabbers, 'upload_for_processing', function() { return upload.promise; });
      soundGrabber.recording_selected(zip);
      open_dialog = 'batch-recording';
      upload.resolve([]);
      waitsFor(function() { return messages.length; });
      runs(function() {
        expect(messages).toEqual(['Your recordings have been imported or updated!']);
        expect(closed).toEqual(0);
      });
    });

    it('should close the import\'s own dialog when it finishes', function() {
      stub(contentGrabbers, 'upload_for_processing', function() { return upload.promise; });
      soundGrabber.recording_selected(zip);
      upload.resolve([]);
      waitsFor(function() { return messages.length; });
      runs(function() {
        expect(closed).toEqual(1);
      });
    });

    it('should let the same zip be chosen again only once its import has failed', function() {
      stub(contentGrabbers, 'upload_for_processing', function() { return upload.promise; });
      soundGrabber.recording_selected(zip);
      expect(input.value).toEqual('something.zip');
      upload.reject({error: 'upload failed'});
      waitsFor(function() { return messages.length; });
      runs(function() {
        expect(messages).toEqual(['Upload failed']);
        expect(input.value).toEqual('');
      });
    });

    it('should let a corrected zip be chosen while the dialog still shows the failure', function() {
      stub(contentGrabbers, 'upload_for_processing', function(file, url, opts, progressor) {
        progressor.set('status', {errored: true});
        return RSVP.reject({error: 'processing failed'});
      });
      soundGrabber.recording_selected(zip);
      waitsFor(function() { return input.value === ''; });
      runs(function() {
        expect(messages).toEqual([]);
        expect(closed).toEqual(0);
      });
    });

    it('should let the same audio file be chosen again when its upload fails', function() {
      stub(contentGrabbers, 'read_file', function() { return RSVP.resolve({target: {result: wav_data_uri}}); });
      stub(LingoLinq.store, 'createRecord', function(type, attrs) { return EmberObject.create(attrs); });
      stub(contentGrabbers, 'save_record', function() { return RSVP.reject({error: 'test failure'}); });
      soundGrabber.recording_selected({type: 'audio/wav', name: 'hello.wav'});
      waitsFor(function() { return messages.length; });
      runs(function() {
        expect(messages).toEqual(['The new sound did not upload, so nothing was changed.']);
        expect(input.value).toEqual('');
      });
    });

    it('should wait out a lost connection, as a board import does, before calling the import failed', function() {
      var options = null;
      stub(contentGrabbers, 'read_file', function() { return RSVP.resolve({target: {result: 'data:application/zip;base64,'}}); });
      stub(persistence, 'ajax', function() { return RSVP.resolve({remote_upload: {}}); });
      stub(contentGrabbers, 'upload_to_remote', function() { return RSVP.resolve({progress: {status_url: '/api/v1/progress/1'}}); });
      stub(progress_tracker, 'track', function(progress, callback, opts) { options = opts || {}; return 1; });
      soundGrabber.recording_selected(zip);
      waitsFor(function() { return options; });
      runs(function() {
        expect(options.give_up_after).toEqual(10 * 60 * 1000);
      });
    });
  });

  describe("native_record_sound", function() {
    it('should make the correct native call', function() {
      var called = false;
      stub(navigator, 'device', {
        capture: {
          captureAudio: function(callback) {
            called = true;
          }
        }
      });
      expect(called).toEqual(false);
      soundGrabber.native_record_sound();
      expect(called).toEqual(true);
    });

    it('should trigger file_selected on result', function() {
      var file = null;
      stub(soundGrabber, 'file_selected', function(f) {
        file = f;
      });
      stub(navigator, 'device', {
        capture: {
          captureAudio: function(callback) {
            callback([
              {name: [], localURL: 'bob.png'},
              {name: [], localURL: 'fred.mp3'}
            ]);
          }
        }
      });
      soundGrabber.native_record_sound();
      waitsFor(function() { return file; });
      runs(function() {
        expect(file.name).toEqual('bob.png');
      });
    });
  });
});
