import {
  describe,
  it,
  itAsync,
  xit,
  expect,
  beforeEach,
  afterEach,
  waitsFor,
  runs,
  stub
} from 'frontend/tests/helpers/jasmine';
import { fake_dbman, queryLog } from 'frontend/tests/helpers/ember_helper';
import RSVP from 'rsvp';
import { cancel_pending_media, has_live_media, reset_pending_media } from '../../utils/pending_media';
import contentGrabbers from '../../utils/content_grabbers';
import LingoLinq from '../../app';
import EmberObject from '@ember/object';
import persistence from '../../utils/persistence';
import app_state from '../../utils/app_state';
import editManager from '../../utils/edit_manager';
import stashes from '../../utils/_stashes';
import progress_tracker from '../../utils/progress_tracker';
import { run as emberRun, later } from '@ember/runloop';

describe("contentGrabbers", function() {
  var button, controller;
  var pictureGrabber, soundGrabber, boardGrabber, linkGrabber;

  beforeEach(function() {
    pictureGrabber = contentGrabbers.pictureGrabber;
    soundGrabber = contentGrabbers.soundGrabber;
    boardGrabber = contentGrabbers.boardGrabber;
    linkGrabber = contentGrabbers.linkGrabber;
    stashes.flush();
    var obj = EmberObject.create({
      sentMessages: {},
      send: function(message) {
        this.sentMessages[message] = arguments;
      }
    });
    controller = EmberObject.extend({
      send: function(message) {
        this.sentMessages[message] = arguments;
      }
    }).create({
      'currentUser': EmberObject.create({user_name: 'bob'}),
      sentMessages: {},
      id: '456',
      licenseOptions: [],
      'board': obj
    });
    stub(app_state, 'controller', controller);
    stub(editManager, 'controller', obj);
    button = EmberObject.extend({
      findContentLocally: function() {
        this.foundContentLocally = true;
        return RSVP.resolve(true);
      }
    }).create();
    contentGrabbers.setup(button, controller);
    contentGrabbers.board_controller = controller.get('board');
  });

  describe("setup", function() {
    it("should setup all three sub-grabbers", function() {
      expect(pictureGrabber.controller).toEqual(controller);
      expect(soundGrabber.controller).toEqual(controller);
      expect(boardGrabber.controller).toEqual(controller);
      expect(pictureGrabber.button).toEqual(button);
      expect(soundGrabber.button).toEqual(button);
      expect(boardGrabber.button).toEqual(button);
    });

  });

  describe("clear", function() {
    it("should clear all three sub-grabbers", function() {
      controller.set('image_search', {});
      controller.set('sound_recording', {recording: true, media_recorder: {state: 'recording', stop: function() {}}});
      controller.set('foundBoards', {});
      contentGrabbers.clear();
      expect(controller.get('image_search')).toEqual(null);
      expect(controller.get('sound_recording.recording')).toEqual(false);
      expect(controller.get('foundBoards')).toEqual(null);
    });
  });

  describe("unlink", function() {
    it("should unlink all three sub-grabbers", function() {
      contentGrabbers.unlink();
      expect(pictureGrabber.controller).toEqual(null);
      expect(soundGrabber.controller).toEqual(null);
      expect(boardGrabber.controller).toEqual(null);
      expect(pictureGrabber.button).toEqual(null);
      expect(soundGrabber.button).toEqual(null);
      expect(boardGrabber.button).toEqual(null);
    });
  });

  describe("save_record", function() {
    // Same-URL images share one saved record (parallel saves, Ember Data identity), except that a
    // record keeping its picture is never merged into one the user cannot edit: the server
    // ignores their changes to it (copy-on-write, pictureGrabber.save_image_preview).
    describe("with a saved image of the same URL", function() {
      var push_image = function(id, url, attrs) {
        return LingoLinq.store.push({ data: {
          id: id, type: 'image', attributes: Object.assign({ url: url }, attrs || {})
        }});
      };
      var save = function(attrs) {
        var res = {done: false};
        var rec = LingoLinq.store.createRecord('image', attrs);
        contentGrabbers.save_record(rec).then(function(r) { res.record = r; res.done = true; }, function(e) { res.error = e; res.done = true; });
        return res;
      };

      it("shares it for a new record that does not keep its picture", function() {
        var url = 'https://example.com/dedupe-1.png';
        var saved = push_image('1_9201', url, {permissions: {edit: false}});
        var res = save({url: url});
        waitsFor(function() { return res.done; });
        runs(function() {
          expect(res.record === saved).toEqual(true);
        });
      });

      it("shares one the user can edit even when the new record keeps its picture", function() {
        var url = 'https://example.com/dedupe-2.png';
        var saved = push_image('1_9202', url, {permissions: {edit: true}});
        var res = save({url: url, preserve_source_image: true});
        waitsFor(function() { return res.done; });
        runs(function() {
          expect(res.record === saved).toEqual(true);
        });
      });

      // Images loaded with a board carry no permissions (board.rb images_and_sounds_for), so
      // "unknown" is the usual state; such a record may be someone else's.
      it("saves a new record that keeps its picture instead of sharing one of unknown ownership that does not", function() {
        var url = 'https://example.com/dedupe-4.png';
        var saved = push_image('1_9204', url);
        queryLog.defineFixture({
          method: 'POST',
          type: 'image',
          compare: function(s) { return s.get('url') == url && s.get('preserve_source_image') === true; },
          response: RSVP.resolve({image: {id: '1_9214', url: url, preserve_source_image: true, permissions: {edit: true}}})
        });
        var res = save({url: url, preserve_source_image: true});
        waitsFor(function() { return res.done; });
        runs(function() {
          expect(res.error).toEqual(undefined);
          expect(res.record === saved).toEqual(false);
          expect(res.record && res.record.get('id')).toEqual('1_9214');
        });
      });

      it("shares one of unknown ownership that already keeps its picture", function() {
        var url = 'https://example.com/dedupe-5.png';
        var saved = push_image('1_9205', url, {preserve_source_image: true});
        var res = save({url: url, preserve_source_image: true});
        waitsFor(function() { return res.done; });
        runs(function() {
          expect(res.record === saved).toEqual(true);
        });
      });

      it("saves a new record that keeps its picture instead of sharing one the user cannot edit", function() {
        var url = 'https://example.com/dedupe-3.png';
        var saved = push_image('1_9203', url, {permissions: {edit: false}});
        queryLog.defineFixture({
          method: 'POST',
          type: 'image',
          compare: function(s) { return s.get('url') == url && s.get('preserve_source_image') === true; },
          response: RSVP.resolve({image: {id: '1_9213', url: url, preserve_source_image: true, permissions: {edit: true}}})
        });
        var res = save({url: url, preserve_source_image: true});
        waitsFor(function() { return res.done; });
        runs(function() {
          expect(res.error).toEqual(undefined);
          expect(res.record === saved).toEqual(false);
          expect(res.record && res.record.get('id')).toEqual('1_9213');
        });
      });

      // What the server actually sends someone who cannot edit: no edit key at all
      // (permissable only writes granted actions; spec/models/button_image_spec.rb).
      it("saves a new record that keeps its picture instead of sharing one whose permissions have no edit key", function() {
        var url = 'https://example.com/dedupe-6.png';
        var saved = push_image('1_9206', url, {permissions: {user_id: '1_2', view: true}, preserve_source_image: true});
        queryLog.defineFixture({
          method: 'POST',
          type: 'image',
          compare: function(s) { return s.get('url') == url && s.get('preserve_source_image') === true; },
          response: RSVP.resolve({image: {id: '1_9216', url: url, preserve_source_image: true, permissions: {user_id: '1_1', view: true, edit: true}}})
        });
        var res = save({url: url, preserve_source_image: true});
        waitsFor(function() { return res.done; });
        runs(function() {
          expect(res.error).toEqual(undefined);
          expect(res.record === saved).toEqual(false);
          expect(res.record && res.record.get('id')).toEqual('1_9216');
        });
      });
    });

    it("should return a promise", function() {
      var obj = EmberObject.extend({
        save: function() { return RSVP.reject(); }
      }).create();
      var res = contentGrabbers.save_record(obj);
      expect(res.then).not.toEqual(null);
      res.then(null, function() {});
    });

    it("should save a data-uri attribute for later processing if set", function() {
      var obj = EmberObject.extend({
        save: function() { return RSVP.defer().promise; }
      }).create({
        url: "data:image/png;..."
      });
      var res = contentGrabbers.save_record(obj);
      expect(obj.get('url')).toEqual("data:image/png;...");
      expect(obj.get('data_url')).toEqual("data:image/png;...");
    });

    it("should save the record", function() {
      var defer = RSVP.defer();
      var save_called = false;
      var obj = EmberObject.extend({
        save: function() { save_called = true; return defer.promise; }
      }).create({
        url: "data:image/png;..."
      });
      var res = contentGrabbers.save_record(obj);
      expect(save_called).toEqual(true);
      expect(obj.get('url')).toEqual("data:image/png;...");
      expect(obj.get('data_url')).toEqual("data:image/png;...");
      defer.resolve(obj);
      var saved = null;
      res.then(function(result) { saved = result; });

      waitsFor(function() { return saved; });
      runs(function() {
        expect(saved).toEqual(obj);
        expect(obj.get('data_url')).toEqual("data:image/png;...");
        expect(obj.get('url')).toEqual("data:image/png;...");
      });
    });

    it("should call upload_to_remote if returned result is pending", function() {
      var defer = RSVP.defer();
      var save_called = false;
      var obj = EmberObject.extend({
        save: function() { save_called = true; return defer.promise; }
      }).create({
        url: "data:image/png;...",
        pending: true
      });
      stub(persistence, 'meta', function(model, obj) {
        return {remote_upload: {a: 2}};
      });

      var uploadArgs = null;
      stub(contentGrabbers, 'upload_to_remote', function(args) {
        uploadArgs = args;
        return RSVP.defer().promise;
      });
      var res = contentGrabbers.save_record(obj);
      defer.resolve(obj);

      waitsFor(function() { return uploadArgs; });
      runs(function() {
        expect(uploadArgs.data_url).toEqual("data:image/png;...");
        expect(uploadArgs.a).toEqual(2);
      });
    });

    it("should error if no metadata (remote upload parameters) are provided", function() {
      var defer = RSVP.defer();
      var save_called = false;
      var obj = EmberObject.extend({
        save: function() { save_called = true; return defer.promise; }
      }).create({
        url: "data:image/png;...",
        pending: true
      });
      var rejected = false;
      stub(persistence, 'meta', function(model, obj) {
        return null;
      });

      var uploadArgs = null;
      stub(contentGrabbers, 'upload_to_remote', function(args) {
        uploadArgs = args;
        return RSVP.defer().promise;
      });
      var res = contentGrabbers.save_record(obj);
      defer.resolve(obj);
      res.then(null, function() {
        rejected = true;
      });

      waitsFor(function() { return rejected; });
      runs();
    });

    it("should error on failed save", function() {
      var defer = RSVP.defer();
      var obj = EmberObject.extend({
        save: function() { return defer.promise; }
      }).create({
        url: "data:image/png;...",
        pending: true
      });

      var res = contentGrabbers.save_record(obj);
      defer.reject({'123': 'abc'});

      var rejection = null;
      res.then(null, function(arg) { rejection = arg; });

      waitsFor(function() { return rejection; });
      runs(function() {
        expect(rejection).toEqual({'error': 'record failed to save', 'ref': {'123': "abc"}});
      });
    });

    it("should error on failed remote upload", function() {
      var defer = RSVP.defer();
      var defer2 = RSVP.defer();
      var save_called = false;
      var obj = EmberObject.extend({
        save: function() { save_called = true; return defer.promise; }
      }).create({
        url: "data:image/png;...",
        pending: true
      });
      stub(persistence, 'meta', function(model, obj) {
        return {remote_upload: {a: 2}};
      });
      stub(contentGrabbers, 'upload_to_remote', function(args) {
        later(function() {
          defer2.reject({
            abc: "123"
          });
        });
        return defer2.promise;
      });
      var res = contentGrabbers.save_record(obj);
      defer.resolve(obj);

      var rejection = null;
      res.then(null, function(arg) { rejection = arg; });

      waitsFor(function() { return rejection; });
      runs(function() {
        expect(rejection).toEqual({abc: "123"});
      });
    });

    it("should resolve on successful pending upload process, returning the original object", function() {
      var defer = RSVP.defer();
      var defer2 = RSVP.defer();
      var save_called = false;
      var obj = EmberObject.extend({
        save: function() { save_called = true; return defer.promise; }
      }).create({
        url: "data:image/png;...",
        pending: true
      });
      stub(persistence, 'meta', function(model, obj) {
        return {remote_upload: {a: 2}};
      });

      stub(contentGrabbers, 'upload_to_remote', function(args) {
        return defer2.promise;
      });
      var res = contentGrabbers.save_record(obj);
      defer.resolve(obj);

      defer2.resolve({
        confirmed: true,
        url: "http://pics.example.com/pic.png"
      });

      waitsFor(function() { return obj.get('pending') === false; });
      runs(function() {
        expect(obj.get('pending')).toEqual(false);
        expect(obj.get('url')).toEqual("http://pics.example.com/pic.png");
      });
    });

    it("should request proxied data url for records with a url but no data url", function() {
      var defer = RSVP.defer();
      var defer2 = RSVP.defer();
      var save_called = false;
      var obj = EmberObject.extend({
        save: function() { save_called = true; return defer.promise; }
      }).create({
        url: "http://www.example.com/pic.png",
        pending: true
      });
      stub(persistence, 'meta', function(model, obj) {
        return {remote_upload: {a: 2}};
      });
      stub(persistence, 'ajax', function(url, opts) {
        if(url == '/api/v1/search/proxy?url=' + encodeURIComponent('http://www.example.com/pic.png')) {
          return RSVP.resolve({
            data: "data:image/png;..."
          });
        } else {
          return RSVP.reject();
        }
      });

      stub(contentGrabbers, 'upload_to_remote', function(args) {
        expect(args.data_url).toEqual('data:image/png;...');
        expect(args.a).toEqual(2);
        return defer2.promise;
      });
      var res = contentGrabbers.save_record(obj);
      defer.resolve(obj);

      defer2.resolve({
        confirmed: true,
        url: "http://pics.example.com/pic2.png"
      });

      waitsFor(function() { return obj.get('pending') === false; });
      runs(function() {
        expect(obj.get('pending')).toEqual(false);
        expect(obj.get('url')).toEqual("http://pics.example.com/pic2.png");
      });
    });
  });

  describe("picture_search", function() {
    xit("should search for pcs symbols correctly", function() {
    });
    xit("should search for symbolstix symbols correctly", function() {
    });
  });

  describe("upload_to_remote", function() {
    it("should return a promise", function() {
      var params = {
        upload_params: {},
        upload_url: "/upload",
        success_url: "/success",
        data_url: "data:image/png;..."
      };
      var res = contentGrabbers.upload_to_remote(params);
      expect(res.then).not.toEqual(null);
      res.then(null, function() { });
    });
    it("should generate a valid FormData object and use it to make an ajax call", function() {
      var upload_args = null;
      stub(persistence, 'ajax', function(args) {
        upload_args = args;
        return RSVP.reject();
      });
      var params = {
        upload_params: {},
        upload_url: "/upload",
        success_url: "/success",
        data_url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAYAAACNbyblAAAAHElEQVQI12P4//8/w38GIAXDIBKE0DHxgljNBAAO9TXL0Y4OHwAAAABJRU5ErkJggg=="
      };
      var res = contentGrabbers.upload_to_remote(params);
      res.then(null, function() { });

      waitsFor(function() { return upload_args; });
      runs(function() {
        expect(upload_args.url).toEqual("/upload");
        expect(upload_args.type).toEqual("POST");
        expect(upload_args.data instanceof window.FormData).toEqual(true);
        expect(upload_args.processData).toEqual(false);
        expect(upload_args.contentType).toEqual(false);
      });
    });
    it("should call the success_url on successful upload", function() {
      var upload_args = null, success_args = null;
      stub(persistence, 'ajax', function(args) {
        if(args.url == '/upload') {
          upload_args = args;
          return RSVP.resolve();
        } else if(args.url == '/success') {
          success_args = args;
          return RSVP.resolve({happy: true});
        }
      });
      var params = {
        upload_params: {},
        upload_url: "/upload",
        success_url: "/success",
        data_url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAYAAACNbyblAAAAHElEQVQI12P4//8/w38GIAXDIBKE0DHxgljNBAAO9TXL0Y4OHwAAAABJRU5ErkJggg=="
      };
      var res = contentGrabbers.upload_to_remote(params);
      var resolution = null;
      res.then(function(data) { resolution = data; }, function() { });

      waitsFor(function() { return resolution; });
      runs(function() {
        expect(success_args.type).toEqual('GET');
        expect(resolution.happy).toEqual(true);
      });
    });
    it("should reject on bad ajax upload", function() {
      var upload_args = null, success_args = null;
      stub(persistence, 'ajax', function(args) {
        if(args.url == '/upload') {
          upload_args = args;
          return RSVP.reject();
        }
      });
      var params = {
        upload_params: {},
        upload_url: "/upload",
        success_url: "/success",
        data_url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAYAAACNbyblAAAAHElEQVQI12P4//8/w38GIAXDIBKE0DHxgljNBAAO9TXL0Y4OHwAAAABJRU5ErkJggg=="
      };
      var res = contentGrabbers.upload_to_remote(params);
      var failed = null;
      res.then(function(data) { }, function() { failed = true; });

      waitsFor(function() { return failed; });
      runs();
    });
    it("should reject on bad success callback", function() {
      var upload_args = null, success_args = null;
      stub(persistence, 'ajax', function(args) {
        if(args.url == '/upload') {
          upload_args = args;
          return RSVP.resolve();
        } else if(args.url == '/success') {
          success_args = args;
          return RSVP.reject({happy: true});
        }
      });
      var params = {
        upload_params: {},
        upload_url: "/upload",
        success_url: "/success",
        data_url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAYAAACNbyblAAAAHElEQVQI12P4//8/w38GIAXDIBKE0DHxgljNBAAO9TXL0Y4OHwAAAABJRU5ErkJggg=="
      };
      var res = contentGrabbers.upload_to_remote(params);
      var failed = null;
      res.then(function(data) { }, function() { failed = true; });

      waitsFor(function() { return failed; });
      runs();
    });
  });

  describe("file_dropped", function() {
    beforeEach(function() {
      checked = false; stub(contentGrabbers, 'check_for_dropped_file', function() { checked = true; });
    });

    /* `file_dropped` schedules `runLater(check_for_dropped_file, 100)`. Each test waits for that
       call (the stub records it in `checked`), so the timer cannot fire in a LATER test, where
       `restoreStubs` has put the real handler back and it would act on whatever `droppedFile`
       is still on the singleton (`{a: 1}` is not a Blob: `read_file`'s FileReader TypeError
       surfaced as an unhandled rejection that QUnit charged to an unrelated test).

       The afterEach also nulls `droppedFile`, so even a late call stays a no-op
       (`check_for_dropped_file` is guarded by `if(drop)`, services/content-grabbers.js:414).
       Kept to the same line count: baselined lint rows below are line-anchored. */
    var checked = false;
    afterEach(function() {
      contentGrabbers.droppedFile = null;
    });

    it("should set droppedFile", function() {
      var file = {a: 1};
      contentGrabbers.board_controller = controller.get('board');
      contentGrabbers.file_dropped('abc', 'image', file);
      expect(contentGrabbers.droppedFile.type).toEqual('image');
      expect(contentGrabbers.droppedFile.file).toEqual(file); waitsFor(function() { return checked; }); runs();
    });
    it("should trigger the button dialog, which will then check for a dropped file", function() {
      var file = {a: 1};
      contentGrabbers.board_controller = controller.get('board');
      contentGrabbers.file_dropped('abc', 'image', file);
      expect(controller.get('board').sentMessages['buttonSelect']).not.toEqual(null); waitsFor(function() { return checked; }); runs();
    });

    /* `file_dropped` reads `board_controller` as its FIRST statement and calls `.send()` on it
       unguarded (services/content-grabbers.js:384). The slot has three production writers
       (routes/board/index.js:124, routes/user/board-detail.js:551,
       routes/user/board-alt/index.js:115) and NO writer that releases it, so the reader has to
       tolerate every shape the slot can actually hold.

       These cases assert on `sentMessages` and `droppedFile`, never on "does not throw". The
       stub's `send` is a plain assignment onto a plain object (:33-38), not `this.set()`, so a
       destroyed stub does NOT throw -- an "it does not throw" assertion is green before the fix
       and proves nothing.

       `droppedFile` matters independently: the `.send('buttonSelect')` is what OPENS the
       button-settings modal, and the modal is what consumes `droppedFile`
       (components/button-settings.js:140, controllers/button-settings.js:41). A file left
       stranded here is applied to whatever button the user opens NEXT. */
    function dropTarget() {
      return EmberObject.create({
        sentMessages: {},
        send: function(message) {
          this.sentMessages[message] = arguments;
        }
      });
    }

    it("still sends buttonSelect to a live board_controller", function() {
      var live = dropTarget();
      contentGrabbers.board_controller = live;
      contentGrabbers.file_dropped('abc', 'image', {a: 1});
      expect(live.sentMessages['buttonSelect']).toBeTruthy();
      expect(contentGrabbers.droppedFile.type).toEqual('image'); waitsFor(function() { return checked; }); runs();
    });

    it("does not send to a destroying board_controller, and strands no file", function() {
      var dead = dropTarget();
      contentGrabbers.board_controller = dead;
      dead.destroy();
      /* PRECONDITION, asserted rather than assumed. The whole test body runs inside one
         emberRun (tests/helpers/jasmine.js:101), so the destroy queue has not flushed yet:
         `isDestroying` is true and `isDestroyed` is still FALSE. The isDestroyed clause is
         covered by the itAsync case below, not by this one. */
      expect(dead.isDestroying).toBe(true);
      expect(dead.isDestroyed).toBe(false);

      contentGrabbers.file_dropped('abc', 'image', {a: 1});

      expect(dead.sentMessages['buttonSelect']).toBe(undefined);
      /* toBe, not toEqual: the shim's toEqual treats undefined and null as "both empty
         values" (tests/helpers/jasmine.js:274-276), which would pass on a slot that was
         never written. */
      expect(contentGrabbers.droppedFile).toBe(null);
    });

    /* Named for what it actually pins. It does NOT discriminate the `isDestroyed` clause:
       destruction only ever advances state and `isDestroying` is `state >= Destroying`, so a
       destroyed object reports BOTH flags and `isDestroyed && !isDestroying` is unreachable.
       Mutating that clause away kills nothing, which is expected, not a gap. What this case
       does pin is that the guard still holds once the destroy queue has actually flushed --
       the sync case above runs inside one emberRun and never gets there. */
    itAsync("the guard still holds after the destroy queue flushes", function() {
      var dead = dropTarget();
      contentGrabbers.board_controller = dead;
      emberRun(function() { dead.destroy(); });
      return new RSVP.Promise(function(resolve) {
        later(function() {
          expect(dead.isDestroyed).toBe(true);
          contentGrabbers.file_dropped('abc', 'image', {a: 1});
          expect(dead.sentMessages['buttonSelect']).toBe(undefined);
          expect(contentGrabbers.droppedFile).toBe(null);
          resolve();
        }, 50);
      });
    });

    it("clears a file stranded by an earlier drop", function() {
      /* Without this the `droppedFile = null` clause cannot be falsified: the describe's
         afterEach already nulls it, so every other case starts at null and the assertion
         passes whether or not the clause exists. The guard also sits BEFORE the assignment,
         so `file_dropped` never strands the file it clears -- the clause only ever matters
         for a file left by a PREVIOUS call, which is the precondition established here.
         Stranded state matters because the next button-settings modal opened for ANY button
         consumes it (components/button-settings.js:140). */
      contentGrabbers.droppedFile = { type: 'image', file: { stale: true } };
      contentGrabbers.board_controller = null;
      contentGrabbers.file_dropped('abc', 'image', {a: 1});
      expect(contentGrabbers.droppedFile).toBe(null);
    });

    it("tolerates a board_controller that is null", function() {
      contentGrabbers.board_controller = null;
      contentGrabbers.file_dropped('abc', 'image', {a: 1});
      expect(contentGrabbers.droppedFile).toBe(null);
    });

    it("tolerates a board_controller with no send method", function() {
      /* The slot's default is `undefined` -- nothing declares it -- and the proxy in
         utils/content_grabbers.js returns undefined for any property before `window.cg` is an
         instance. This is the case that makes the `typeof ctrl.send` clause load-bearing. */
      contentGrabbers.board_controller = {};
      contentGrabbers.file_dropped('abc', 'image', {a: 1});
      expect(contentGrabbers.droppedFile).toBe(null);
    });
  });

  describe("file_pasted", function() {
    it("should call file_selected with the first matching image", function() {
      var image = null;
      var i1 = {type: 'video/mp4'};
      var i2 = {type: 'image/png'};
      stub(i2, 'getAsFile', function() { return 'asdfasdf'; });
      stub(pictureGrabber, 'file_selected', function(r) {
        image = r;
      });
      contentGrabbers.file_pasted('image', [
        i1, i2
      ]);
      expect(image).toEqual('asdfasdf');
    });
  });

  describe("check_for_dropped_file", function() {
    it("should call the correct handler for the dropped file/link type", function() {
      contentGrabbers.droppedFile = {
        file: {url: "happy"}
      };
      var callee = null;
      stub(pictureGrabber, 'web_image_dropped', function() {
        callee = 'pictureGrabber.web_image_dropped';
      });
      stub(pictureGrabber, 'file_selected', function() {
        callee = 'pictureGrabber.file_selected';
      });
      stub(soundGrabber, 'file_selected', function() {
        callee = 'soundGrabber.file_selected';
      });
      contentGrabbers.check_for_dropped_file();
      expect(callee).toEqual('pictureGrabber.web_image_dropped');

      contentGrabbers.droppedFile = {
        type: 'image',
        file: {}
      };
      contentGrabbers.check_for_dropped_file();
      expect(callee).toEqual('pictureGrabber.file_selected');

      contentGrabbers.droppedFile = {
        type: 'sound',
        file: {}
      };
      contentGrabbers.check_for_dropped_file();
      expect(callee).toEqual('soundGrabber.file_selected');
    });
  });

  describe("file_selected", function() {
    var files = [{
        type: 'image/png'
      }, {
        type: 'audio/mp3'
      }];
    it("should look for the first image or audio, but only handle one", function() {
      var callees = [];
      stub(pictureGrabber, 'file_selected', function(image) {
        callees.push({type: 'image', file: image});
      });
      stub(soundGrabber, 'file_selected', function(image) {
        callees.push({type: 'sound', file: image});
      });
      contentGrabbers.file_selected('image', files);
      expect(callees).toEqual([{type: 'image', file: files[0]}]);
      callees = [];
      contentGrabbers.file_selected('sound', files);
      expect(callees).toEqual([{type: 'sound', file: files[1]}]);
    });
    it("should alert with error messages", function() {
      var alert_message = null;
      stub(window, 'alert', function(message) {
        alert_message = message;
      });
      contentGrabbers.file_selected('image', []);
      expect(alert_message).toEqual("No valid image found");
      contentGrabbers.file_selected('sound', []);
      expect(alert_message).toEqual("No valid sound found");
      contentGrabbers.file_selected('bacon', []);
      expect(alert_message).toEqual("bad file");
    });
    it("should treat audio files with empty or video MIME as sounds by extension", function() {
      var chosen = [];
      stub(soundGrabber, 'file_selected', function(file) {
        chosen.push(file);
      });
      stub(window, 'alert', function() { });
      var emptyMp3 = {type: '', name: 'beep.mp3'};
      contentGrabbers.file_selected('sound', [emptyMp3]);
      expect(chosen).toEqual([emptyMp3]);
      chosen = [];
      var m4aAsVideo = {type: 'video/mp4', name: 'clip.m4a'};
      contentGrabbers.file_selected('sound', [m4aAsVideo]);
      expect(chosen).toEqual([m4aAsVideo]);
      chosen = [];
      var wavOctet = {type: 'application/octet-stream', name: 'drum.wav'};
      contentGrabbers.file_selected('sound', [wavOctet]);
      expect(chosen).toEqual([wavOctet]);
    });
    it("should still reject non-audio files for sound upload", function() {
      var called = false;
      stub(soundGrabber, 'file_selected', function() {
        called = true;
      });
      var alert_message = null;
      stub(window, 'alert', function(message) {
        alert_message = message;
      });
      contentGrabbers.file_selected('sound', [{type: 'image/png', name: 'pic.png'}]);
      expect(called).toEqual(false);
      expect(alert_message).toEqual("No valid sound found");
    });

    it("should call recording_selected when appropriate", function() {
      var file = null;
      var i1 = {type: 'application/zip', name: 'something.zip'};
      var i2 = {type: 'audio/mp3', name: 'something.mp3'};
      var i3 = {type: 'image/png', name: 'something.png'};
      stub(soundGrabber, 'recording_selected', function(r) {
        file = r;
      });
      contentGrabbers.file_selected('recording', [
        i1, i2
      ]);
      expect(file.name).toEqual('something.zip');
      contentGrabbers.file_selected('recording', [
        i2, i1
      ]);
      expect(file.name).toEqual('something.zip');
      contentGrabbers.file_selected('recording', [
        i2, i3
      ]);
      expect(file.name).toEqual('something.mp3');
      contentGrabbers.file_selected('recording', [
        i3
      ]);
      expect(file).toEqual(null);
    });
  });

  describe("content_dropped", function() {
    it("should call file_dropped if a picture (link) was dropped", function() {
      stashes.set('current_mode', 'edit');
      app_state.set('currentBoardState', {});
      expect(app_state.get('edit_mode')).toEqual(true);

      var args = null;
      stub(contentGrabbers, 'file_dropped', function() {
        args = [];
        for(var idx = 0; idx < arguments.length; idx++) {
          args.push(arguments[idx]);
        }
      });
      contentGrabbers.content_dropped('abc', {
        files: [],
        items: [{}, {
          getAsString: function(callback) {
            callback("bob");
          }
        }],
        types: ["", "text/uri-list"]
      });
      waitsFor(function() { return args; });
      runs(function() {
        expect(args).toEqual(['abc', 'image', {url: 'bob'}]);
      });
    });
    it("should call file_dropped for image or audio file objects", function() {
      stashes.set('current_mode', 'edit');
      app_state.set('currentBoardState', {});
      expect(app_state.get('edit_mode')).toEqual(true);

      var args = null;
      stub(contentGrabbers, 'file_dropped', function() {
        args = [];
        for(var idx = 0; idx < arguments.length; idx++) {
          args.push(arguments[idx]);
        }
      });
      contentGrabbers.content_dropped('abc', {
        files: [{type: ""}, {
          type: 'image/png'
        }]
      });
      expect(args).toEqual(['abc', 'image', {type: 'image/png'}]);

      contentGrabbers.content_dropped('abc', {
        files: [{type: ""}, {
          type: 'audio/mp3'
        }]
      });
      expect(args).toEqual(['abc', 'sound', {type: 'audio/mp3'}]);
    });
    it("should do nothing when not in edit mode", function() {
      stashes.set('current_mode', 'default');
      expect(app_state.get('edit_mode')).toEqual(false);

      var args = null;
      stub(contentGrabbers, 'file_dropped', function() {
        args = arguments;
      });
      contentGrabbers.content_dropped('abc', {
        files: [{type: ""}, {
          type: 'image/png'
        }]
      });
      expect(args).toEqual(null);
    });
    it("should alert for unrecognized drop types", function() {
      var message = null;
      stub(window, 'alert', function(m) { message = m; });
      stashes.set('current_mode', 'edit');
      app_state.set('currentBoardState', {});
      expect(app_state.get('edit_mode')).toEqual(true);
      contentGrabbers.content_dropped('abc', {files: [], items: []});
      expect(message).toEqual("Unrecognized drop type");

      contentGrabbers.content_dropped('abc', {
        files: [{type: ""}]
      });
      expect(message).toEqual("No valid images or sounds found");

      contentGrabbers.content_dropped('abc', {
        files: [],
        items: [{}],
        types: []
      });
      expect(message).toEqual("Unrecognized drop type");
    });

    // 2026-10-02 (requested: drag and drop to replace a button's image on board-alt AND
    // board-detail). board-alt used to open the button-settings modal for a dropped image.
    it("applies a dropped image straight to the button on the Basic board page (board-alt)", function() {
      stashes.set('current_mode', 'edit');
      app_state.set('currentBoardState', {});
      app_state.set('current_route', 'user.board-alt.index');
      var applied = null, modal_flow = null;
      stub(contentGrabbers, 'apply_dropped_image_to_button', function(id, image) { applied = [id, image]; return RSVP.resolve(); });
      stub(contentGrabbers, 'file_dropped', function() { modal_flow = arguments; });
      contentGrabbers.content_dropped('abc', { files: [{ type: 'image/png' }] });
      expect(applied).toEqual(['abc', { type: 'image/png' }]);
      expect(modal_flow).toEqual(null);
      app_state.set('current_route', null);
    });
  });

  /* THE SPINNER (2026-10-02, requested: "after the user drops the image, add a spinner indicating
     it is working on replacing the image"). The button shows an overlay while the upload runs,
     which goes when it settles; a failed upload says so. */
  describe("apply_dropped_image_to_button", function() {
    function makeButton() {
      var el = document.createElement('a');
      el.className = 'button';
      el.setAttribute('data-id', 'drop-btn');
      document.body.appendChild(el);
      return el;
    }

    it("shows a spinner on the button while uploading, and removes it when done", function() {
      var el = makeButton();
      var finish = null, changed = null;
      stub(pictureGrabber, 'save_image_preview', function() {
        return new RSVP.Promise(function(resolve) { finish = function() { resolve(EmberObject.create({ id: 'img1', url: 'http://x/img.png' })); }; });
      });
      stub(editManager, 'change_button', function(id, attrs) { changed = [id, attrs.image_id]; });
      var done = false;
      contentGrabbers.apply_dropped_image_to_button('drop-btn', { url: 'http://x/img.png' }).then(function() { done = true; });
      waitsFor(function() { return finish; });
      runs(function() {
        expect(el.querySelector('.ll-drop-uploading')).not.toEqual(null);
        finish();
      });
      waitsFor(function() { return done; });
      runs(function() {
        expect(changed).toEqual(['drop-btn', 'img1']);
        expect(document.querySelector('.ll-drop-uploading')).toEqual(null);
        el.remove();
      });
    });

    it("removes the spinner and tells the user when the upload fails", function() {
      var el = makeButton();
      var errors = [];
      stub(pictureGrabber, 'save_image_preview', function() { return RSVP.reject({ error: 'nope' }); });
      stub(window.modal, 'error', function(m) { errors.push(m); });
      var settled = false;
      contentGrabbers.apply_dropped_image_to_button('drop-btn', { url: 'http://x/img.png' }).then(function() { settled = true; }, function() { settled = true; });
      waitsFor(function() { return settled; });
      runs(function() {
        expect(document.querySelector('.ll-drop-uploading')).toEqual(null);
        expect(errors).toEqual(['Upload failed']);
        el.remove();
      });
    });
    it("holds Save while the dropped image uploads, and does not apply it once cancelled", function() {
      var el = makeButton();
      var finish = null, changed = null;
      stub(pictureGrabber, 'save_image_preview', function() {
        return new RSVP.Promise(function(resolve) { finish = function() { resolve(EmberObject.create({ id: 'img1', url: 'http://x/img.png' })); }; });
      });
      stub(editManager, 'change_button', function(id, attrs) { changed = [id, attrs.image_id]; });
      var done = false;
      contentGrabbers.apply_dropped_image_to_button('drop-btn', { url: 'http://x/img.png' }).then(function() { done = true; });
      waitsFor(function() { return finish; });
      runs(function() {
        expect(has_live_media()).toEqual(true);
        cancel_pending_media();
        finish();
      });
      waitsFor(function() { return done; });
      runs(function() {
        expect(changed).toEqual(null);
        expect(has_live_media()).toEqual(false);
        expect(document.querySelector('.ll-drop-uploading')).toEqual(null);
        el.remove();
        reset_pending_media();
      });
    });
  });

  describe("read_file", function() {
    it("should return a promise", function() {
      var blob = new window.Blob([0], {type: 'image/png'});
      expect(contentGrabbers.read_file(blob).then).not.toEqual(null);
    });
    it("should read file contents and return them as a data URI", function() {
      var blob = new window.Blob([0], {type: 'image/png'});
      var data_returned = false;
      contentGrabbers.read_file(blob).then(function(data) {
        data_returned = data.target.result == "data:image/png;base64,MA==";
      });
      waitsFor(function() { return data_returned; });
      runs();
    });
  });

  describe("upload_for_processing", function() {
    [[true, 600000], [undefined, undefined]].forEach(function(row) {
      it('waits longer for the server only while a tracked import runs: ' + row[0], function() {
        stub(contentGrabbers, 'read_file', function() { return RSVP.resolve({target: {result: 'asdf'}}); });
        stub(persistence, 'ajax', function() { return RSVP.resolve({remote_upload: {}}); });
        stub(contentGrabbers, 'upload_to_remote', function() { return RSVP.resolve({progress: {status_url: '/status'}}); });
        var tracked = null;
        stub(progress_tracker, 'track', function(progress, callback, opts) {
          tracked = {opts: opts};
          callback({status: 'finished', result: []});
        });
        contentGrabbers.upload_for_processing({name: 'a.obz'}, 'api/url', {}, EmberObject.create({trackingImport: row[0]}));
        waitsFor(function() { return tracked; });
        runs(function() {
          expect(tracked.opts && tracked.opts.give_up_after).toEqual(row[1]);
        });
      });
    });

    it('should read the file', function() {
      var f = {name: 'file.txt', type: 'text/zip'};
      stub(contentGrabbers, 'read_file', function(file) {
        expect(file).toEqual(f);
        return RSVP.reject({a: 1});
      });
      var p = contentGrabbers.upload_for_processing(f, 'api/url', {a: 2}, EmberObject.create());
      var result = null;
      var error = null;
      p.then(function(res) { result = res; }, function(err) { error = err; });
      waitsFor(function() { return error; });
      runs(function() {
        expect(error).toEqual({a: 1});
      });
    });

    it('should post to the URL', function() {
      var f = {name: 'file.txt', type: 'text/zip'};
      stub(contentGrabbers, 'read_file', function(file) {
        expect(file).toEqual(f);
        return RSVP.resolve({
          target: {
            result: 'asdf'
          }
        });
      });
      stub(persistence, 'ajax', function(url, opts) {
        expect(url).toEqual('api/url');
        expect(opts).toEqual({
          type: 'POST',
          data: {a: 2}
        });
        return RSVP.reject({b: 1});
      });
      var p = contentGrabbers.upload_for_processing(f, 'api/url', {a: 2}, EmberObject.create());
      var result = null;
      var error = null;
      p.then(function(res) { result = res; }, function(err) { error = err; });
      waitsFor(function() { return error; });
      runs(function() {
        expect(error).toEqual({b: 1});
      });
    });

    it('should call upload_to_remote', function() {
      var f = {name: 'file.txt', type: 'text/zip'};
      stub(contentGrabbers, 'read_file', function(file) {
        expect(file).toEqual(f);
        return RSVP.resolve({
          target: {
            result: 'asdf'
          }
        });
      });
      stub(persistence, 'ajax', function(url, opts) {
        expect(url).toEqual('api/url');
        expect(opts).toEqual({
          type: 'POST',
          data: {a: 2}
        });
        return RSVP.resolve({remote_upload: {}});
      });
      stub(contentGrabbers, 'upload_to_remote', function(opts) {
        expect(opts).toEqual({data_url: 'asdf', success_method: 'POST'});
        return RSVP.resolve({progress: {c: 1}});
      });
      stub(progress_tracker, 'track', function(progress, callback) {
        expect(progress).toEqual({c: 1});
        callback({status: 'errored'});
      });
      var prog = EmberObject.create();
      var p = contentGrabbers.upload_for_processing(f, 'api/url', {a: 2}, prog);
      var result = null;
      var error = null;
      p.then(function(res) { result = res; }, function(err) { error = err; });
      waitsFor(function() { return error; });
      runs(function() {
        expect(prog.get('status')).toEqual({errored: true});
        expect(error).toEqual({error: 'processing failed'});
      });
    });

    it('should track progress', function() {
      var f = {name: 'file.txt', type: 'text/zip'};
      stub(contentGrabbers, 'read_file', function(file) {
        expect(file).toEqual(f);
        return RSVP.resolve({
          target: {
            result: 'asdf'
          }
        });
      });
      stub(persistence, 'ajax', function(url, opts) {
        expect(url).toEqual('api/url');
        expect(opts).toEqual({
          type: 'POST',
          data: {a: 2}
        });
        return RSVP.resolve({remote_upload: {}});
      });
      stub(contentGrabbers, 'upload_to_remote', function(opts) {
        expect(opts).toEqual({data_url: 'asdf', success_method: 'POST'});
        return RSVP.resolve({progress: {c: 1}});
      });
      stub(progress_tracker, 'track', function(progress, callback) {
        expect(progress).toEqual({c: 1});
        callback({status: 'finished', result: 'winning'});
      });
      var prog = EmberObject.create();
      var p = contentGrabbers.upload_for_processing(f, 'api/url', {a: 2}, prog);
      var result = null;
      var error = null;
      p.then(function(res) { result = res; }, function(err) { error = err; });
      waitsFor(function() { return result; });
      runs(function() {
        expect(prog.get('status')).toEqual({finished: true});
        expect(result).toEqual('winning');
      });
    });

    it('should return a promise', function() {
      var f = {name: 'file.txt', type: 'text/zip'};
      stub(contentGrabbers, 'read_file', function(file) {
        expect(file).toEqual(f);
        return RSVP.reject({a: 1});
      });
      var p = contentGrabbers.upload_for_processing(f, 'api/url', {a: 2}, EmberObject.create());
      expect(p).not.toEqual(null);
      expect(p.then).not.toEqual(null);
      p.then(null, function() { });
    });
  });
    // A picture picked by URL (a library search result) is created pending, with an upload form
    // for the client, unless the server already stores that URL (Uploader.valid_remote_url?). The
    // form arrives keyed by the new record's id (utils/extras.js upload_params_by_id); the meta
    // stub stands for another create's form, which this record must never use.
    describe("save_record, an image saved by URL", function() {
      var pushed_ids = [];
      afterEach(function() {
        pushed_ids.forEach(function(id) { window.lingoLinqExtras.upload_params_take(id); });
        pushed_ids = [];
      });
      // opts.form: push an upload form for the created id; opts.upload: makes upload_to_remote's answer;
      // opts.server_fetch: answers the PUT that asks the server to fetch the picture (default: a 404, no retry)
      var setup = function(url, response, opts) {
        var res = {uploads: [], server_fetches: [], server_fetch_urls: []};
        if(opts.form) {
          pushed_ids.push(response.image.id);
          window.lingoLinqExtras.upload_params_by_id[response.image.id] = {a: 2};
        }
        var ajax = persistence.ajax;
        stub(persistence, 'ajax', function(req) {
          if(req === '/api/v1/search/proxy?url=' + encodeURIComponent(url)) {
            return opts.proxy ? opts.proxy() : RSVP.resolve({data: 'data:image/png;base64,AAAA'});
          }
          if(String(req).indexOf('/api/v1/images/') === 0 && arguments[1] && arguments[1].type === 'PUT') {
            res.server_fetches.push(arguments[1]);
            res.server_fetch_urls.push(req);
            return opts.server_fetch ? opts.server_fetch(res.server_fetches.length) : RSVP.reject({fakeXHR: {status: 404}});
          }
          return ajax.apply(this, arguments);
        });
        stub(persistence, 'meta', function(model, obj) {
          return obj ? null : {remote_upload: {a: 'another create'}};
        });
        stub(contentGrabbers, 'upload_to_remote', function(args) {
          res.uploads.push(args);
          return opts.upload();
        });
        // answers one create only, so a second create of the URL needs a fixture of its own
        queryLog.defineFixture({
          method: 'POST',
          type: 'image',
          compare: function(s) {
            if(s.get('url') != url || res.created) { return false; }
            res.created = true;
            return true;
          },
          response: RSVP.resolve(response)
        });
        return res;
      };
      var save = function(url) {
        var res = {done: false};
        var rec = LingoLinq.store.createRecord('image', {url: url, content_type: 'image/png', preserve_source_image: true});
        contentGrabbers.save_record(rec).then(function(r) { res.record = r; res.done = true; }, function(e) { res.error = e; res.done = true; });
        return res;
      };

      it("uploads the picture when the server answers pending", function() {
        var url = 'https://example.com/by-url-1.png';
        var net = setup(url, {image: {id: '1_9221', url: null, pending: true, content_type: 'image/png'}},
          {form: true, upload: function() { return RSVP.resolve({confirmed: true, url: 'https://uploads.example.com/9221.png'}); }});
        var res = save(url);
        waitsFor(function() { return res.done; });
        runs(function() {
          expect(res.error).toEqual(undefined);
          expect(net.uploads.length).toEqual(1);
          expect(net.uploads[0] && net.uploads[0].data_url).toEqual('data:image/png;base64,AAAA');
          expect(net.uploads[0] && net.uploads[0].a).toEqual(2);
          expect(res.record && res.record.get('url')).toEqual('https://uploads.example.com/9221.png');
          expect(res.record && res.record.get('pending')).toEqual(false);
        });
      });

      it("does not upload a picture the server already stores", function() {
        var url = 'https://example.com/by-url-2.png';
        var net = setup(url, {image: {id: '1_9222', url: url, content_type: 'image/png'}}, {form: false});
        var res = save(url);
        waitsFor(function() { return res.done; });
        runs(function() {
          expect(res.error).toEqual(undefined);
          expect(net.uploads.length).toEqual(0);
          expect(res.record && res.record.get('url')).toEqual(url);
        });
      });

      it("does not use another create's upload form for a pending record without its own", function() {
        var url = 'https://example.com/by-url-3.png';
        var net = setup(url, {image: {id: '1_9223', url: null, pending: true, content_type: 'image/png'}}, {form: false});
        var res = save(url);
        waitsFor(function() { return res.done; });
        runs(function() {
          expect(res.error).toEqual(undefined);
          expect(net.uploads.length).toEqual(0);
          expect(res.record && res.record.get('id')).toEqual('1_9223');
        });
      });

      it("shares one save and one upload between two saves of the same URL", function() {
        var url = 'https://example.com/by-url-4.png';
        var net = setup(url, {image: {id: '1_9224', url: null, pending: true, content_type: 'image/png'}},
          {form: true, upload: function() { return RSVP.resolve({confirmed: true, url: 'https://uploads.example.com/9224.png'}); }});
        var first = save(url);
        var second = save(url);
        waitsFor(function() { return first.done && second.done; });
        runs(function() {
          expect(first.error).toEqual(undefined);
          expect(second.error).toEqual(undefined);
          expect(net.uploads.length).toEqual(1);
          expect(second.record === first.record).toEqual(true);
          expect(second.record && second.record.get('url')).toEqual('https://uploads.example.com/9224.png');
        });
      });

      it("leaves the record pending when the upload fails, and a later save of the URL tries again", function() {
        var url = 'https://example.com/by-url-5.png';
        var net = setup(url, {image: {id: '1_9225', url: null, pending: true, content_type: 'image/png'}},
          {form: true, upload: function() { return RSVP.reject({error: "upload failed"}); }});
        var first = save(url);
        var second = null;
        waitsFor(function() { return first.done; });
        runs(function() {
          expect(first.error).toEqual(undefined);
          expect(first.record && first.record.get('id')).toEqual('1_9225');
          expect(first.record && first.record.get('pending')).toEqual(true);
          var pending = contentGrabbers.get('_pendingImageSavesByUrl') || {};
          expect(pending[persistence.normalize_url(url)]).toEqual(undefined);
          queryLog.defineFixture({
            method: 'POST',
            type: 'image',
            compare: function(s) { return s.get('url') == url; },
            response: RSVP.resolve({image: {id: '1_9226', url: null, pending: true, content_type: 'image/png'}})
          });
          pushed_ids.push('1_9226');
          window.lingoLinqExtras.upload_params_by_id['1_9226'] = {a: 2};
          second = save(url);
        });
        waitsFor(function() { return second && second.done; });
        runs(function() {
          expect(second.record && second.record.get('id')).toEqual('1_9226');
          expect(net.uploads.length).toEqual(2);
        });
      });

      // The server keeps the address of a picture still waiting for its upload, and an editor's save of the
      // record makes it fetch the picture itself (uploadable.rb check_for_pending, images_controller.rb update).
      it("asks the server to fetch the picture when the upload from this device fails", function() {
        var url = 'https://example.com/by-url-6.png';
        var net = setup(url, {image: {id: '1_9227', url: null, pending: true, content_type: 'image/png'}},
          {form: true, upload: function() { return RSVP.reject({error: "upload failed"}); },
           server_fetch: function() { return RSVP.resolve({image: {id: '1_9227', url: url, pending: false}}); }});
        var res = save(url);
        waitsFor(function() { return res.done; });
        runs(function() {
          expect(res.error).toEqual(undefined);
          expect(net.server_fetches.length).toEqual(1);
          expect(net.server_fetch_urls).toEqual(['/api/v1/images/1_9227']);
          expect(net.server_fetches[0].data).toEqual({image: {}});
          expect(res.record && res.record.get('url')).toEqual(url);
          expect(res.record && res.record.get('pending')).toEqual(false);
          expect(res.record && res.record.get('picture_not_saved')).toEqual(false);
        });
      });

      it("tries the server fetch again after a 5xx, then marks the picture not saved", function() {
        var url = 'https://example.com/by-url-7.png';
        var waits = [];
        stub(contentGrabbers, 'server_fetch_wait', function(n) { waits.push(n); return RSVP.resolve(); });
        var net = setup(url, {image: {id: '1_9228', url: null, pending: true, content_type: 'image/png'}},
          {form: true, upload: function() { return RSVP.reject({error: "upload failed"}); },
           server_fetch: function(n) { return RSVP.reject(n === 1 ? {fakeXHR: {status: 500}} : {fakeXHR: {status: 503}}); }});
        var res = save(url);
        waitsFor(function() { return res.done; });
        runs(function() {
          expect(res.error).toEqual(undefined);
          expect(net.server_fetches.length).toEqual(3);
          expect(waits).toEqual([0, 1]);
          expect(res.record && res.record.get('pending')).toEqual(true);
          expect(res.record && res.record.get('picture_not_saved')).toEqual(true);
        });
      });

      // The picture proxy runs on the server: when it refuses the address, the server cannot fetch it either.
      it("does not ask the server when the picture proxy refused the address", function() {
        var url = 'https://example.com/by-url-9.png';
        var net = setup(url, {image: {id: '1_9240', url: null, pending: true, content_type: 'image/png'}},
          {form: true, upload: function() { return RSVP.resolve({confirmed: true, url: 'https://uploads.example.com/9240.png'}); },
           proxy: function() { return RSVP.reject({fakeXHR: {status: 400}}); }});
        var res = save(url);
        waitsFor(function() { return res.done; });
        runs(function() {
          expect(res.error).toEqual(undefined);
          expect(net.uploads.length).toEqual(0);
          expect(net.server_fetches.length).toEqual(0);
          expect(res.record && res.record.get('picture_not_saved')).toEqual(true);
        });
      });

      it("asks the server when the picture proxy did not answer", function() {
        var url = 'https://example.com/by-url-10.png';
        var net = setup(url, {image: {id: '1_9241', url: null, pending: true, content_type: 'image/png'}},
          {form: true, upload: function() { return RSVP.resolve({confirmed: true, url: 'https://uploads.example.com/9241.png'}); },
           proxy: function() { return RSVP.reject({fakeXHR: {status: 504}}); },
           server_fetch: function() { return RSVP.resolve({image: {id: '1_9241', url: url, pending: false}}); }});
        var res = save(url);
        waitsFor(function() { return res.done; });
        runs(function() {
          expect(net.server_fetches.length).toEqual(1);
          expect(res.record && res.record.get('url')).toEqual(url);
          expect(res.record && res.record.get('picture_not_saved')).toEqual(false);
        });
      });

      // No answer is sent once more by the ajax layer itself (utils/extras.js), so not again here.
      [{offline: true, error: "not online"}, {fakeXHR: {status: 0}}, {fakeXHR: {status: 422}}].forEach(function(answer, idx) {
        it("does not try the server fetch again when offline, after no answer, or after a 4xx (" + idx + ")", function() {
          var url = 'https://example.com/by-url-8-' + idx + '.png';
          var waits = [];
          stub(contentGrabbers, 'server_fetch_wait', function(n) { waits.push(n); return RSVP.resolve(); });
          var net = setup(url, {image: {id: '1_929' + idx, url: null, pending: true, content_type: 'image/png'}},
            {form: true, upload: function() { return RSVP.reject({error: "upload failed"}); },
             server_fetch: function() { return RSVP.reject(answer); }});
          var res = save(url);
          waitsFor(function() { return res.done; });
          runs(function() {
            expect(net.server_fetches.length).toEqual(1);
            expect(waits).toEqual([]);
            expect(res.record && res.record.get('picture_not_saved')).toEqual(true);
          });
        });
      });
    });
});
