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
import {
  fakeRecorder,
  fakeCanvas,
  queryLog,
  easyPromise,
  queue_promise,
  stubNavigatorGetUserMedia
} from 'frontend/tests/helpers/ember_helper';
import RSVP from 'rsvp';
import modal from '../../utils/modal';
import { cancel_pending_media, when_media_settled, has_live_media, reset_pending_media } from '../../utils/pending_media';
import contentGrabbers from '../../utils/content_grabbers';
import editManager from '../../utils/edit_manager';
import persistence from '../../utils/persistence';
import app_state from '../../utils/app_state';
import stashes from '../../utils/_stashes';
import EmberObject from '@ember/object';
import LingoLinq from '../../app';
import $ from 'jquery';

function persistenceAjaxUrl(urlOrOpts) {
  return typeof urlOrOpts === 'string' ? urlOrOpts : urlOrOpts.url;
}

function stubRemoteUploadAjax(options) {
  options = options || {};
  stub(persistence, 'ajax', function(urlOrOpts) {
    var url = persistenceAjaxUrl(urlOrOpts);
    if(url == 'http://upload.com/') {
      if(options.uploadReject) {
        return RSVP.reject('');
      }
      return RSVP.resolve('');
    } else if(url == '/success') {
      return RSVP.resolve(options.successResponse || {
        confirmed: true,
        url: 'http://pics.com/piccy.png'
      });
    }
    return RSVP.resolve({});
  });
}

var tinyDataPreview = {
  url: 'data:image/png;base64,MA==',
  width: 1,
  height: 1
};

describe('pictureGrabber', function() {
  var pictureGrabber;
  var navigator = window.navigator;

  var button = null, controller = null;
  beforeEach(function() {
    pictureGrabber = contentGrabbers.pictureGrabber;
    contentGrabbers.unlink();
    if (pictureGrabber) {
      pictureGrabber._activeImageSavePromise = null;
      if (typeof pictureGrabber.set === 'function') {
        pictureGrabber.set('_pendingImageSavesByUrl', {});
      } else {
        pictureGrabber._pendingImageSavesByUrl = {};
      }
    }

    var obj = EmberObject.create({
      'controllers': {'application': {
        'currentUser': EmberObject.create({user_name: 'bob', profile_url: 'http://www.bob.com/bob'})
      }}
    });
    app_state.set('currentUser', obj.get('controllers.application.currentUser'));
    controller = EmberObject.extend({
      send: function(message) {
        this.sentMessages[message] = arguments;
      },
      model: EmberObject.create({id: '456'})
    }).create({
      sentMessages: {},
      licenseOptions: [],
      'controllers': {'board': obj}
    });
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
      button.set('image', {id: 1, check_for_editable_license: function() { checked = true; }});
      stub(button, 'findContentLocally', function() {
        return RSVP.resolve();
      });
      pictureGrabber.setup(button, controller);
      waitsFor(function() { return checked; });
      runs(function() {
        expect(pictureGrabber.controller).toEqual(controller);
        expect(pictureGrabber.button).toEqual(button);
      });
    });
  });

  describe('clearing', function() {
    it('should clear uploaded or recorded sounds properly', function() {
      pictureGrabber.setup(button, controller);
      controller.set('image_preview', {});
      controller.set('image_search', {});
      pictureGrabber.clear_image_preview();
      expect(controller.get('image_preview')).toEqual(null);
      expect(controller.get('image_search')).not.toEqual(null);

      var mr = fakeRecorder();
      mr.state = 'recording';
      controller.set('webcam', {stream: mr});
      pictureGrabber.clear();
      expect(mr.stopped).toEqual(true);
      expect(controller.get('image_search')).toEqual(null);
      expect(controller.get('webcam')).toEqual(null);
    });
  });

  describe('dropping files', function() {
    it('should set the dropped image URL on the controller', function() {
      pictureGrabber.setup(button, controller);
      var promise = easyPromise();
      stub($, 'ajax', function(url, args) {
        if(url == "/api/v1/search/proxy?url=http%3A%2F%2Fpics.com%2Fcow.png") {
          return promise;
        }
      });

      pictureGrabber.web_image_dropped({file: {url: "http://pics.com/cow.png"}});
      waitsFor(function() { return controller.get('model.image_field'); });
      runs(function() {
        expect(controller.get('model.image_field')).toEqual("http://pics.com/cow.png");
        promise.resolve({
          data: "data:image/png;aaa===",
          content_type: "image/png"
        });
      });
//       waitsFor(function() { return controller.get('image_preview'); })
//       runs(function() {
//         expect(controller.get('image_preview.url')).toEqual("data:image/png;aaa===");
//       });
    });
  });

  describe('picking files', function() {
    it('should set data from the provided file on the controller', function() {
      pictureGrabber.setup(button, controller);
      var file = new window.Blob([0], {type: 'image/png'});
      file.name = "pic.png";
      pictureGrabber.file_selected(file);
      waitsFor(function() { return controller.get('image_preview'); });
      runs(function() {
        expect(controller.get('image_preview.name')).toEqual('pic.png');
        expect(controller.get('image_preview.url')).toEqual('data:image/png;base64,MA==');
      });
    });

    it('should trigger avatar callbacks for avatar file selection events', function() {
      var results = [];
      pictureGrabber.setup(button, controller);
      var file = new window.Blob([0], {type: 'image/png'});
      file.name = "pic.png";

      contentGrabbers.avatar_result = function(bool, str) {
        results.push([bool, str]);
      };
      stub(contentGrabbers, 'read_file', function(f) {
        expect(f).toEqual(file);
        return RSVP.resolve({
          target: {
            result: 'haha'
          }
        });
      });
      stub(pictureGrabber, 'size_image', function(str) {
        expect(str).toEqual('haha');
        return RSVP.resolve({
          url: 'data:image/png;000000',
          width: 200,
          height: 200
        });
      });
      stub(contentGrabbers, 'save_record', function(rec) {
        expect(!!rec.get('url').match(/data/)).toEqual(true);
        expect(rec.get('width')).toEqual(200);
        expect(rec.get('height')).toEqual(200);
        expect(rec.get('avatar')).toEqual(true);
        return RSVP.resolve('whatever');
      });
      pictureGrabber.file_selected(file, 'avatar');
      expect(results.length).toEqual(1);
      expect(results[0]).toEqual([true, 'loading']);

      waitsFor(function() { return results.length >= 2; });
      runs(function() {
        expect(results[1]).toEqual([true, 'whatever']);
      });
    });
  });

  describe('pick_preview', function() {
    it('should normalize nested license objects from symbol search results', function() {
      pictureGrabber.setup(button, controller);
      controller.set('image_search', {term: 'North Dakota'});
      pictureGrabber.pick_preview({
        image_url: 'https://example.com/north-dakota.svg',
        width: 500,
        height: 500,
        content_type: 'image/svg+xml',
        external_id: '936',
        license: {
          type: 'CC BY-SA',
          author_name: 'Symbol Author',
          author_url: 'https://example.com/author',
          copyright_notice_url: 'https://creativecommons.org/licenses/by-sa/4.0/',
          source_url: 'https://example.com/source',
          uneditable: true
        }
      });
      var preview = controller.get('image_preview');
      expect(preview.url).toEqual('https://example.com/north-dakota.svg');
      expect(preview.width).toEqual(500);
      expect(preview.height).toEqual(500);
      expect(preview.external_id).toEqual('936');
      expect(preview.license.type).toEqual('CC BY-SA');
      expect(preview.license.author_name).toEqual('Symbol Author');
      expect(typeof preview.license.type).toEqual('string');
    });

    it('should support flat license fields from legacy search results', function() {
      pictureGrabber.setup(button, controller);
      pictureGrabber.pick_preview({
        image_url: 'https://example.com/cat.jpg',
        license: 'CC By',
        license_url: 'https://creativecommons.org/licenses/by/4.0/',
        author: 'Flickr User',
        author_url: 'https://www.flickr.com/people/user/'
      });
      var preview = controller.get('image_preview');
      expect(preview.license.type).toEqual('CC By');
      expect(preview.license.author_name).toEqual('Flickr User');
      expect(preview.license.copyright_notice_url).toEqual('https://creativecommons.org/licenses/by/4.0/');
    });
  });

  describe('image licenses', function() {
    it('should return correctly license type when set, defaulting to private', function() {
      pictureGrabber.setup(button, controller);
      expect(controller.get('image_preview.license.type')).toEqual(undefined);

      controller.set('image_preview', {license: {type: 'abc'}});
      expect(controller.get('image_preview.license.type')).toEqual('abc');
    });
    it('should set default license settings on image_preview when it changes', function() {
      pictureGrabber.setup(button, controller);
      expect(controller.get('image_preview')).toEqual(undefined);
      controller.set('image_preview', {});
      expect(controller.get('image_preview.license.author_name')).toEqual('bob');
      expect(controller.get('image_preview.license.author_url')).toMatch(/\/bob$/);
    });
  });

  describe('editing a picture', function() {
    it('should set editor mode to true', function() {
      pictureGrabber.setup(button, controller);
      controller.set('image_preview', {url: 'data:image/png'});
      pictureGrabber.edit_image_preview();
      waitsFor(function() { return controller.get('image_preview.editor'); });
      runs();
    });

    it('should stash the image on the editManager for postMessage callback', function() {
      pictureGrabber.setup(button, controller);
      controller.set('image_preview', {url: 'data:image/png'});
      // The stash happens in a promise's .then (edit_image_preview), so it is waited for, like the
      // tests either side; and cleared first, so the previous test's stash of this same image cannot
      // satisfy it (approved 2026-10-02: alone this failed, after its neighbour it passed on leftovers).
      editManager.stashedImage = null;
      pictureGrabber.edit_image_preview();
      waitsFor(function() { return editManager.stashedImage; });
      runs(function() {
        expect(editManager.stashedImage.url).toEqual('data:image/png');
      });
    });

    it('should generate a data-uri for remote images before trying to edit', function() {
      pictureGrabber.setup(button, controller);
      controller.set('image_preview', {url: 'http://www.picture.com'});
      stub(persistence, 'ajax', function() {
        return RSVP.resolve({content_tye: 'image/png', data: 'data:image/png'});
      });
      // The test above stashes this same data-uri. Clear it first so waitsFor cannot
      // succeed on that leftover (GitHub #1101). The neighbour above does the same.
      editManager.stashedImage = null;
      pictureGrabber.edit_image_preview();
      waitsFor(function() { return editManager.stashedImage; });
      runs(function() {
        expect(editManager.stashedImage.url).toEqual('data:image/png');
      });
    });
    it('should allow editing the already-set image');
  });

  describe('clear_image', function() {
    it('should have cleared the specified image', function() {
      pictureGrabber.setup(button, controller);
      controller.set('image_preview', {url: 'http://www.picture.com'});
      controller.set('model.image', 'http://www.picture.com');
      pictureGrabber.clear_image();
      expect(controller.get('model.image')).toEqual(null);
      expect(controller.get('image_preview')).toEqual(null);
    });
  });

  describe('save_pending', function() {
    it('should save image_preview if defined');
    it('should save image license settings only if changed');
  });

  describe('selecting a picture', function() {
    it('should do nothing if there isn\'t an image_preview', function() {
      queryLog.slice(0, 0);
      pictureGrabber.select_image_preview();
      expect((queryLog[queryLog.length - 1] || {}).method).not.toEqual('POST');
    });
    it('should create a new image record correctly', function() {
      pictureGrabber.setup(button, controller);
      controller.set('image_preview', {url: 'http://example.com/logo.png', width: 100, height: 100});
      var button_set = false;
      stub(editManager, 'change_button', function(id, args) {
        if(id == '456' && args.image_id == '123') { button_set = true; }
      });
      queryLog.defineFixture({
        method: 'POST',
        type: 'image',
        compare: function(s) { return s.get('url') == 'http://example.com/logo.png'; },
        response: RSVP.resolve({image: {id: '123', url: 'http://example.com/logo.png'}})
      });
      pictureGrabber.select_image_preview();
      waitsFor(function() { return controller.get('model.image'); });
      runs(function() {
        expect(controller.get('model.image.id')).toEqual('123');
        expect(controller.get('model.image.url')).toEqual('http://example.com/logo.png');
        expect(controller.get('model.image.url')).toEqual('http://example.com/logo.png');
        expect(button_set).toEqual(true);
        expect(controller.get('image_preview')).toEqual(null);
      });
    });
    it('should fail creating an image if no meta information provided', function() {
      var alerted = false, blocked = false, message = null;
      // #1399 section 6 (rewritten with Traci's approval, 2026-12-01): the failure is now the app's error toast, not a blocking alert.
      stub(window, 'alert', function() { blocked = true; });
      stub(modal, 'error', function(msg) { message = msg; alerted = true; });
      pictureGrabber.setup(button, controller);
      controller.set('image_preview', tinyDataPreview);
      var button_set = false;
      stub(editManager, 'change_button', function(id, args) {
        if(id == '456' && args.image_id == '123') { button_set = true; }
      });
      queryLog.defineFixture({
        method: 'POST',
        type: 'image',
        compare: function(s) { return s.get('data_url') == 'data:image/png;base64,MA=='; },
        response: RSVP.resolve({image: {id: '123', url: null, pending: true}})
      });
      stubRemoteUploadAjax();
      pictureGrabber.select_image_preview();
      waitsFor(function() { return alerted; });
      runs(function() {
        expect(message).toEqual("The new picture did not upload, so the button was not changed.");
        expect(blocked).toEqual(false);
      });
    });
    it('should fail creating an image if the upload fails', function() {
      var alerted = false, blocked = false, message = null;
      // #1399 section 6 (rewritten with Traci's approval, 2026-12-01): the failure is now the app's error toast, not a blocking alert.
      stub(window, 'alert', function() { blocked = true; });
      stub(modal, 'error', function(msg) { message = msg; alerted = true; });
      pictureGrabber.setup(button, controller);
      controller.set('image_preview', tinyDataPreview);
      var button_set = false;
      stub(editManager, 'change_button', function(id, args) {
        if(id == '456' && args.image_id == '123') { button_set = true; }
      });
      queryLog.defineFixture({
        method: 'POST',
        type: 'image',
        compare: function(s) { return s.get('data_url') == 'data:image/png;base64,MA=='; },
        response: RSVP.resolve({image: {id: '123', url: null, pending: true}, meta: {remote_upload: {data_url: "/api", upload_url: "http://upload.com/", success_url: "/success", upload_params: {a: "1", b: "2"}}}})
      });
      stubRemoteUploadAjax({uploadReject: true});
      var saveFailed = false;
      pictureGrabber.select_image_preview().then(function() {}, function() {
        saveFailed = true;
      });
      waitsFor(function() { return alerted; });
      runs(function() {
        expect(button_set).toEqual(false);
        expect(message).toEqual("The new picture did not upload, so the button was not changed.");
        expect(blocked).toEqual(false);
      });
    });
    it('should name the button in the in-app message when its picture does not upload', function() {
      var message = null;
      stub(window, 'alert', function() { });
      stub(modal, 'error', function(msg) { message = msg; });
      controller.set('model.label', 'cup');
      pictureGrabber.setup(button, controller);
      controller.set('image_preview', tinyDataPreview);
      queryLog.defineFixture({
        method: 'POST',
        type: 'image',
        compare: function(s) { return s.get('data_url') == 'data:image/png;base64,MA=='; },
        response: RSVP.resolve({image: {id: '123', url: null, pending: true}, meta: {remote_upload: {data_url: "/api", upload_url: "http://upload.com/", success_url: "/success", upload_params: {a: "1", b: "2"}}}})
      });
      stubRemoteUploadAjax({uploadReject: true});
      pictureGrabber.select_image_preview().then(function() {}, function() {});
      waitsFor(function() { return message; });
      runs(function() {
        expect(message).toEqual("The new picture for \"cup\" did not upload, so the button was not changed.");
      });
    });
    it('should fail creating an image if the confirmation step fails', function() {
      var alerted = false, blocked = false, message = null;
      // #1399 section 6 (rewritten with Traci's approval, 2026-12-01): the failure is now the app's error toast, not a blocking alert.
      stub(window, 'alert', function() { blocked = true; });
      stub(modal, 'error', function(msg) { message = msg; alerted = true; });
      pictureGrabber.setup(button, controller);
      controller.set('image_preview', tinyDataPreview);
      var button_set = false;
      stub(editManager, 'change_button', function(id, args) {
        if(id == '456' && args.image_id == '123') { button_set = true; }
      });
      queryLog.defineFixture({
        method: 'POST',
        type: 'image',
        compare: function(s) { return s.get('data_url') == 'data:image/png;base64,MA=='; },
        response: RSVP.resolve({image: {id: '123', url: null, pending: true}, meta: {remote_upload: {data_url: "/api", upload_url: "http://upload.com/", success_url: "/success", upload_params: {a: "1", b: "2"}}}})
      });
      stubRemoteUploadAjax({successResponse: {confirmed: false}});
      pictureGrabber.select_image_preview();
      waitsFor(function() { return alerted; });
      runs(function() {
        expect(message).toEqual("The new picture did not upload, so the button was not changed.");
        expect(blocked).toEqual(false);
      });
    });
    it('should send a pending image to the remote file storage', function() {
      pictureGrabber.setup(button, controller);
      controller.set('image_preview', {
        url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAYAAACNbyblAAAAHElEQVQI12P4//8/w38GIAXDIBKE0DHxgljNBAAO9TXL0Y4OHwAAAABJRU5ErkJggg==',
        width: 5,
        height: 5
      });
      var button_set = false;
      stub(editManager, 'change_button', function(id, args) {
        if(id == '456' && args.image_id == '123') { button_set = true; }
      });
      queryLog.defineFixture({
        method: 'POST',
        type: 'image',
        compare: function(s) { return s.get('data_url') == 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAYAAACNbyblAAAAHElEQVQI12P4//8/w38GIAXDIBKE0DHxgljNBAAO9TXL0Y4OHwAAAABJRU5ErkJggg=='; },
        response: RSVP.resolve({image: {id: '123', url: null, pending: true}, meta: {remote_upload: {data_url: "/api", upload_url: "http://upload.com/", success_url: "/success", upload_params: {a: "1", b: "2"}}}})
      });
      stubRemoteUploadAjax();
      pictureGrabber.select_image_preview();
      waitsFor(function() { return controller.get('model.image'); });
      runs(function() {
        expect(controller.get('model.image.id')).toEqual('123');
        expect(controller.get('model.image.url')).toEqual('http://pics.com/piccy.png');
        expect(button_set).toEqual(true);
        expect(controller.get('image_preview')).toEqual(null);
      });
    });
    it('should use license provided on preview if specified', function() {
      pictureGrabber.setup(button, controller);
      controller.set('image_preview', {url: 'http://example.com/logo.png', width: 100, height: 100, license: {type: 'Uncool', author_name: 'Bob'}});
      var correct_license = false;
      stub(editManager, 'change_button', function(id, args) { });
      queryLog.defineFixture({
        method: 'POST',
        type: 'image',
        compare: function(s) {
          correct_license = s.get('license.type') == 'Uncool' && s.get('license.author_name') == "Bob";
          return s.get('url') == 'http://example.com/logo.png';
        },
        response: RSVP.resolve({image: {id: '123', url: 'http://example.com/logo.png'}})
      });
      pictureGrabber.select_image_preview();
      waitsFor(function() { return correct_license; });
      runs();
    });
    it('should use license defined by user if none specified on the preview', function() {
      pictureGrabber.setup(button, controller);
      controller.set('image_preview', {url: 'http://example.com/logo.png', width: 100, height: 100});
      var correct_license = false;
      stub(editManager, 'change_button', function(id, args) { });
      queryLog.defineFixture({
        method: 'POST',
        type: 'image',
        compare: function(s) {
          correct_license = s.get('license.type') == 'private' && s.get('license.author_name') == 'bob';
          return s.get('url') == 'http://example.com/logo.png';
        },
        response: RSVP.resolve({image: {id: '123', url: 'http://example.com/logo.png'}})
      });
      pictureGrabber.select_image_preview();
      waitsFor(function() { return correct_license; });
      runs();
    });

    describe('pending_image on the button the save started from', function() {
      var startSave = function(save, changes) {
        pictureGrabber.setup(button, controller);
        controller.set('image_preview', {url: 'https://example.com/test-picked.png', width: 100, height: 100});
        stub(pictureGrabber, 'save_image_preview', function() { return save.promise; });
        stub(editManager, 'change_button', function(id, args) { changes.push({id: id, image_id: args.image_id}); });
        var state = {settled: false};
        pictureGrabber.select_image_preview().then(function() { state.settled = true; }, function() { state.settled = true; });
        return state;
      };
      var savedImage = function() {
        return EmberObject.create({id: '123', url: 'https://example.com/test-picked.png'});
      };

      it('should clear pending_image after a successful save while settings stay open', function() {
        var save = RSVP.defer();
        var changes = [];
        var model = controller.get('model');
        var state = startSave(save, changes);
        expect(model.get('pending_image')).toEqual(true);
        save.resolve(savedImage());
        waitsFor(function() { return state.settled; });
        runs(function() {
          expect(model.get('pending_image')).toEqual(false);
          expect(model.get('image.id')).toEqual('123');
          expect(changes[0]).toEqual({id: '456', image_id: '123'});
        });
      });

      it('should clear pending_image after a failed save while settings stay open', function() {
        stub(window, 'alert', function() { });
        var save = RSVP.defer();
        var changes = [];
        var model = controller.get('model');
        var state = startSave(save, changes);
        expect(model.get('pending_image')).toEqual(true);
        save.reject({error: 'test failure'});
        waitsFor(function() { return state.settled; });
        runs(function() {
          expect(model.get('pending_image')).toEqual(false);
          expect(changes.length).toEqual(0);
        });
      });

      it('should clear pending_image when settings close before the save succeeds', function() {
        var save = RSVP.defer();
        var changes = [];
        var model = controller.get('model');
        var state = startSave(save, changes);
        expect(model.get('pending_image')).toEqual(true);
        controller.destroy();
        save.resolve(savedImage());
        waitsFor(function() { return state.settled; });
        runs(function() {
          expect(changes[0]).toEqual({id: '456', image_id: '123'});
          expect(model.get('pending_image')).toEqual(false);
        });
      });

      it('should clear pending_image when settings close before the save fails', function() {
        stub(window, 'alert', function() { });
        var save = RSVP.defer();
        var changes = [];
        var model = controller.get('model');
        var state = startSave(save, changes);
        expect(model.get('pending_image')).toEqual(true);
        controller.destroy();
        save.reject({error: 'test failure'});
        waitsFor(function() { return state.settled; });
        runs(function() {
          expect(changes.length).toEqual(0);
          expect(model.get('pending_image')).toEqual(false);
        });
      });

      it('should leave the next button\'s settings alone when the first save finishes after moving on', function() {
        var save = RSVP.defer();
        var changes = [];
        var model = controller.get('model');
        var state = startSave(save, changes);
        var nextController = EmberObject.create({model: EmberObject.create({id: '789'})});
        controller.destroy();
        pictureGrabber.setup(button, nextController);
        nextController.set('image_preview', {url: 'https://example.com/test-next.png', license: {type: 'private'}});
        save.resolve(savedImage());
        waitsFor(function() { return state.settled; });
        runs(function() {
          expect(changes[0]).toEqual({id: '456', image_id: '123'});
          expect(model.get('pending_image')).toEqual(false);
          expect(nextController.get('image_preview.url')).toEqual('https://example.com/test-next.png');
          expect(nextController.get('model.image')).toEqual(undefined);
          expect(nextController.get('model.pending_image')).toEqual(undefined);
        });
      });

      it('should keep pending_image set while an edited image saves', function() {
        var save = RSVP.defer();
        var changes = [];
        var model = controller.get('model');
        pictureGrabber.setup(button, controller);
        controller.set('image_preview', {url: 'https://example.com/test-picked.png', editor: true, license: {type: 'private'}});
        stub(pictureGrabber, 'edited_image_data', 'data:image/png;base64,MA==');
        stub(pictureGrabber, 'save_image_preview', function() { return save.promise; });
        stub(editManager, 'change_button', function(id, args) { changes.push({id: id, image_id: args.image_id}); });
        var settled = false;
        pictureGrabber.select_image_preview().then(function() { settled = true; }, function() { settled = true; });
        expect(model.get('pending_image')).toEqual(true);
        save.resolve(savedImage());
        waitsFor(function() { return settled; });
        runs(function() {
          expect(changes[0]).toEqual({id: '456', image_id: '123'});
          expect(model.get('pending_image')).toEqual(false);
        });
      });

      it('should not apply a picture whose upload was cancelled', function() {
        var save = RSVP.defer();
        var changes = [];
        var model = controller.get('model');
        var state = startSave(save, changes);
        expect(has_live_media()).toEqual(true);
        cancel_pending_media();
        save.resolve(savedImage());
        waitsFor(function() { return state.settled; });
        runs(function() {
          expect(changes.length).toEqual(0);
          expect(model.get('image')).toEqual(undefined);
          expect(model.get('pending_image')).toEqual(false);
          reset_pending_media();
        });
      });

      it('should report a failed pick as failed and a saved pick as landed', function() {
        stub(window, 'alert', function() { });
        var save = RSVP.defer();
        var changes = [];
        var result = null;
        var state = startSave(save, changes);
        when_media_settled().then(function(res) { result = res; });
        save.reject({error: 'test failure'});
        waitsFor(function() { return state.settled && result; });
        runs(function() {
          expect(result.failed).toEqual(1);
          expect(result.landed).toEqual(0);
          reset_pending_media();
        });
      });
    });

    describe('save_image_preview', function() {
      var valid_image = function() {
        var canvas = document.createElement('canvas');
        return canvas.toDataURL();
      };

      it('should read content type from a data url', function() {
        pictureGrabber.setup(button, controller);
        var image = null;
        stub(contentGrabbers, 'save_record', function(img) {
          image = img;
          return RSVP.resolve();
        });
        var done = false;
        pictureGrabber.save_image_preview({
          url: valid_image(),
          license: {type: 'CC By'}
        }).then(function() { done = true; }, function() { done = true; });
        waitsFor(function() { return done; });
        runs(function() {
          expect(image).toNotEqual(null);
          expect(image.get('content_type')).toEqual('image/png');
        });
      });

      it('should find a matching license url if missing', function() {
        pictureGrabber.setup(button, controller);
        var image = null;
        stub(contentGrabbers, 'save_record', function(img) {
          image = img;
          return RSVP.resolve();
        });
        var done = false;
        pictureGrabber.save_image_preview({
          url: valid_image(),
          license: {type: 'CC By'}
        }).then(function() { done = true; }, function() { done = true; });
        waitsFor(function() { return done; });
        runs(function() {
          expect(image).toNotEqual(null);
          expect(image.get('license.copyright_notice_url')).toEqual("https://creativecommons.org/licenses/by/4.0/");
        });
      });

      it('should load the image for measuring', function() {
        pictureGrabber.setup(button, controller);
        var image = null;
        stub(contentGrabbers, 'save_record', function(img) {
          image = img;
          return RSVP.resolve();
        });
        var done = false;
        pictureGrabber.save_image_preview({
          url: valid_image(),
          license: {type: 'CC By'}
        }).then(function() { done = true; }, function() { done = true; });
        waitsFor(function() { return done; });
        runs(function() {
          expect(image).toNotEqual(null);
          expect(image.get('width')).toEqual(300);
          expect(image.get('height')).toEqual(150);
        });
      });

      it('should use provided width and height without probing Image()', function() {
        pictureGrabber.setup(button, controller);
        var image = null;
        var imageConstructed = false;
        stub(window, 'Image', function() {
          imageConstructed = true;
          return document.createElement('img');
        });
        stub(contentGrabbers, 'save_record', function(img) {
          image = img;
          return RSVP.resolve({image: {id: '123', url: 'https://example.com/pic.svg'}});
        });
        var done = false;
        pictureGrabber.save_image_preview({
          url: 'https://example.com/pic.svg',
          width: 480,
          height: 320,
          license: {type: 'CC By', copyright_notice_url: 'https://creativecommons.org/licenses/by/4.0/'}
        }).then(function() { done = true; }, function() { done = true; });
        waitsFor(function() { return done; });
        runs(function() {
          expect(imageConstructed).toEqual(false);
          expect(image).toNotEqual(null);
          expect(image.get('width')).toEqual(480);
          expect(image.get('height')).toEqual(320);
        });
      });

      it('should create and save the record on successful measurement', function() {
        pictureGrabber.setup(button, controller);
        var image = null;
        stub(contentGrabbers, 'save_record', function(img) {
          image = img;
          return RSVP.resolve();
        });
        var done = false;
        pictureGrabber.save_image_preview({
          url: valid_image(),
          license: {type: 'CC By'}
        }).then(function() { done = true; }, function() { done = true; });
        waitsFor(function() { return done; });
        runs(function() {
          expect(image).toNotEqual(null);
        });
      });

      // A picked picture whose URL matches a loaded record the user cannot edit (a library picture,
      // or another user's): the server ignores their changes to it (images_controller#update), so
      // "keep my chosen picture" goes on a record they own (copy-on-write). These run the real
      // save_record and its same-URL dedupe; only the adapter is faked (queryLog fixtures).
      describe('reusing a loaded picture with the same URL', function() {
        var push_image = function(id, url, attrs) {
          return LingoLinq.store.push({ data: {
            id: id,
            type: 'image',
            attributes: Object.assign({ url: url, width: 10, height: 10 }, attrs || {})
          }});
        };
        var pick = function(url) {
          var res = {done: false};
          pictureGrabber.save_image_preview({
            url: url, width: 10, height: 10, license: {type: 'CC By'}
          }).then(function(img) { res.image = img; res.done = true; }, function(err) { res.error = err; res.done = true; });
          return res;
        };
        var requests = function(method) {
          return queryLog.filter(function(e) { return e.method == method && e.type && e.type.modelName == 'image'; });
        };
        var expect_post = function(url, new_id) {
          var posted = {};
          queryLog.defineFixture({
            method: 'POST',
            type: 'image',
            compare: function(s) {
              if(s.get('url') == url) { posted.preserve = s.get('preserve_source_image'); return true; }
              return false;
            },
            response: RSVP.resolve({image: {id: new_id, url: url, preserve_source_image: true, permissions: {edit: true}}})
          });
          return posted;
        };
        var expect_put = function(id, response_image) {
          queryLog.defineFixture({
            method: 'PUT',
            type: 'image',
            compare: function(s) { return (s.id || (s.get && s.get('id'))) == id; },
            response: RSVP.resolve({image: response_image})
          });
        };

        it('saves the choice on a new record when the picture is someone else\'s', function() {
          pictureGrabber.setup(button, controller);
          var url = 'https://example.com/shared-1.png';
          var shared = push_image('1_9101', url, {permissions: {edit: false}});
          var posted = expect_post(url, '1_9111');
          var res = pick(url);
          waitsFor(function() { return res.done; });
          runs(function() {
            expect(res.error).toEqual(undefined);
            expect(requests('PUT').length).toEqual(0);
            expect(posted.preserve).toEqual(true);
            expect(res.image && res.image.get('id')).toEqual('1_9111');
            expect(res.image && res.image.get('preserve_source_image')).toEqual(true);
            expect(shared.get('preserve_source_image')).toNotEqual(true);
          });
        });

        it('saves the choice on a new record when the server answers that it cannot edit the picture', function() {
          pictureGrabber.setup(button, controller);
          var url = 'https://example.com/shared-2.png';
          push_image('1_9102', url);
          // what a refused update returns: the picture as it is, without preserve_source_image
          expect_put('1_9102', {id: '1_9102', url: url, permissions: {edit: false}});
          var posted = expect_post(url, '1_9112');
          var res = pick(url);
          waitsFor(function() { return res.done; });
          runs(function() {
            expect(res.error).toEqual(undefined);
            expect(requests('PUT').length).toEqual(1);
            expect(posted.preserve).toEqual(true);
            expect(res.image && res.image.get('id')).toEqual('1_9112');
          });
        });

        // The shapes the server actually sends someone who cannot edit: no edit key at all
        // (permissable only writes granted actions; spec/models/button_image_spec.rb).
        it('saves the choice on a new record when the picture\'s permissions have no edit key', function() {
          pictureGrabber.setup(button, controller);
          var url = 'https://example.com/shared-10.png';
          var shared = push_image('1_9110', url, {permissions: {user_id: '1_2', view: true}});
          var posted = expect_post(url, '1_9120');
          var res = pick(url);
          waitsFor(function() { return res.done; });
          runs(function() {
            expect(res.error).toEqual(undefined);
            expect(requests('PUT').length).toEqual(0);
            expect(posted.preserve).toEqual(true);
            expect(res.image && res.image.get('id')).toEqual('1_9120');
            expect(shared.get('preserve_source_image')).toNotEqual(true);
          });
        });

        it('saves the choice on a new record when the refused update answers with no edit key', function() {
          pictureGrabber.setup(button, controller);
          var url = 'https://example.com/shared-11.png';
          push_image('1_9131', url);
          expect_put('1_9131', {id: '1_9131', url: url, permissions: {user_id: '1_2', view: true}});
          var posted = expect_post(url, '1_9121');
          var res = pick(url);
          waitsFor(function() { return res.done; });
          runs(function() {
            expect(res.error).toEqual(undefined);
            expect(requests('PUT').length).toEqual(1);
            expect(posted.preserve).toEqual(true);
            expect(res.image && res.image.get('id')).toEqual('1_9121');
          });
        });

        it('reuses the user\'s copy when they pick the same picture again after a refused update', function() {
          pictureGrabber.setup(button, controller);
          var url = 'https://example.com/shared-9.png';
          var shared = push_image('1_9109', url);
          expect_put('1_9109', {id: '1_9109', url: url, permissions: {edit: false}});
          expect_post(url, '1_9119');
          var first = pick(url);
          var second = null;
          waitsFor(function() { return first.done; });
          runs(function() {
            expect(first.image && first.image.get('id')).toEqual('1_9119');
            // the refused update puts the shared record's flag back to what the server holds
            expect(shared.get('preserve_source_image')).toNotEqual(true);
            expect(shared.get('hasDirtyAttributes')).toEqual(false);
            second = pick(url);
          });
          waitsFor(function() { return second && second.done; });
          runs(function() {
            expect(second.error).toEqual(undefined);
            expect(requests('PUT').length).toEqual(1);
            expect(requests('POST').length).toEqual(1);
            expect(second.image && second.image.get('id')).toEqual('1_9119');
          });
        });

        it('puts the flag back after a refused update when an earlier pick left it unsaved', function() {
          pictureGrabber.setup(button, controller);
          var url = 'https://example.com/shared-16.png';
          var shared = push_image('1_9138', url);
          // what an earlier pick whose update failed leaves behind: the flag set locally, not saved
          shared.set('preserve_source_image', true);
          expect_put('1_9138', {id: '1_9138', url: url, permissions: {user_id: '1_2', view: true}});
          var posted = expect_post(url, '1_9148');
          var res = pick(url);
          waitsFor(function() { return res.done; });
          runs(function() {
            expect(res.error).toEqual(undefined);
            expect(posted.preserve).toEqual(true);
            expect(res.image && res.image.get('id')).toEqual('1_9148');
            expect(shared.get('preserve_source_image')).toNotEqual(true);
            expect(shared.get('hasDirtyAttributes')).toEqual(false);
            // only the flag is put back
            expect(shared.get('url')).toEqual(url);
            expect(shared.get('permissions')).toEqual({user_id: '1_2', view: true});
          });
        });

        it('updates the user\'s own picture loaded with a board in place, without a copy', function() {
          pictureGrabber.setup(button, controller);
          var url = 'https://example.com/own-13.png';
          push_image('1_9133', url);
          expect_put('1_9133', {id: '1_9133', url: url, preserve_source_image: true, permissions: {user_id: '1_1', view: true, edit: true}});
          var res = pick(url);
          waitsFor(function() { return res.done; });
          runs(function() {
            expect(res.error).toEqual(undefined);
            expect(requests('PUT').length).toEqual(1);
            expect(requests('POST').length).toEqual(0);
            expect(res.image && res.image.get('id')).toEqual('1_9133');
          });
        });

        it('tries a match of unknown ownership before one the server sent without an edit key', function() {
          pictureGrabber.setup(button, controller);
          var url = 'https://example.com/mixed-14.png';
          push_image('1_9134', url, {permissions: {user_id: '1_2', view: true}});
          push_image('1_9135', url);
          expect_put('1_9135', {id: '1_9135', url: url, preserve_source_image: true, permissions: {user_id: '1_1', view: true, edit: true}});
          var res = pick(url);
          waitsFor(function() { return res.done; });
          runs(function() {
            expect(res.error).toEqual(undefined);
            expect(requests('PUT').length).toEqual(1);
            expect(requests('POST').length).toEqual(0);
            expect(res.image && res.image.get('id')).toEqual('1_9135');
          });
        });

        it('prefers a saved picture to a placeholder for the same URL', function() {
          pictureGrabber.setup(button, controller);
          var url = 'https://example.com/placeholder-15.png';
          var placeholder = LingoLinq.store.createRecord('image', {url: url});
          placeholder.set('id', '1_9136');
          placeholder.set('incomplete', true);
          push_image('1_9137', url, {permissions: {user_id: '1_2', view: true}});
          var posted = expect_post(url, '1_9147');
          var res = pick(url);
          waitsFor(function() { return res.done; });
          runs(function() {
            expect(res.error).toEqual(undefined);
            expect(requests('PUT').length).toEqual(0);
            expect(requests('POST').length).toEqual(1);
            expect(posted.preserve).toEqual(true);
            expect(res.image && res.image.get('id')).toEqual('1_9147');
            // the placeholder is left alone, not saved as the user's choice
            expect(res.image === placeholder).toEqual(false);
            expect(placeholder.get('preserve_source_image')).toNotEqual(true);
          });
        });

        // Offline, a picture loaded with a board has no permissions (board.rb), and the offline save
        // answers without them, so a refusal at sync would go unseen and drop the choice (mobile #3 F5).
        it('offline, a picture loaded with a board gets a copy the person owns', function() {
          pictureGrabber.setup(button, controller);
          var url = 'https://example.com/offline-1.png';
          var shared = push_image('1_9160', url);
          // what the offline store answers an update with: the local copy, still without permissions
          expect_put('1_9160', {id: '1_9160', url: url, preserve_source_image: true});
          var posted = expect_post(url, '1_9161');
          var was_online = persistence.get('online');
          persistence.set('online', false);
          var res = pick(url);
          waitsFor(function() { return res.done; });
          runs(function() {
            persistence.set('online', was_online);
            expect(res.error).toEqual(undefined);
            expect(requests('PUT').length).toEqual(0);
            expect(requests('POST').length).toEqual(1);
            expect(posted.preserve).toEqual(true);
            expect(res.image && res.image.get('id')).toEqual('1_9161');
            expect(shared.get('preserve_source_image')).toNotEqual(true);
          });
        });

        it('online, a picture loaded with a board is still updated in place', function() {
          pictureGrabber.setup(button, controller);
          var url = 'https://example.com/online-1.png';
          push_image('1_9162', url);
          expect_put('1_9162', {id: '1_9162', url: url, preserve_source_image: true, permissions: {edit: true}});
          var res = pick(url);
          waitsFor(function() { return res.done; });
          runs(function() {
            expect(res.error).toEqual(undefined);
            expect(requests('POST').length).toEqual(0);
            expect(res.image && res.image.get('id')).toEqual('1_9162');
          });
        });

        // A placeholder (utils/button.js) is the only record for the URL when the picture is already
        // shown on a loaded board. It has no content_type, and saving it would POST a record that
        // already carries a server id, which the server refuses with a 400 (images_controller#create).
        it('creates a new record when only a placeholder matches', function() {
          pictureGrabber.setup(button, controller);
          var url = 'https://example.com/placeholder-16.png';
          var placeholder = LingoLinq.store.createRecord('image', {url: url});
          placeholder.set('id', '1_9150');
          placeholder.set('incomplete', true);
          var posted = {};
          queryLog.defineFixture({
            method: 'POST',
            type: 'image',
            compare: function(s) {
              if(s.get('url') == url) {
                posted.count = (posted.count || 0) + 1;
                posted.record = s;
                posted.content_type = s.get('content_type');
                return true;
              }
              return false;
            },
            response: RSVP.resolve({image: {id: '1_9151', url: url, preserve_source_image: true, permissions: {edit: true}}})
          });
          var res = pick(url);
          waitsFor(function() { return res.done; });
          runs(function() {
            expect(res.error).toEqual(undefined);
            expect(posted.count).toEqual(1);
            expect(posted.record === placeholder).toEqual(false);
            expect(!!posted.content_type).toEqual(true);
            expect(res.image && res.image.get('id')).toEqual('1_9151');
            expect(res.image === placeholder).toEqual(false);
            expect(placeholder.get('preserve_source_image')).toNotEqual(true);
          });
        });

        it('updates the picture in place for someone who can edit it', function() {
          pictureGrabber.setup(button, controller);
          var url = 'https://example.com/own-3.png';
          push_image('1_9103', url, {permissions: {edit: true}});
          expect_put('1_9103', {id: '1_9103', url: url, preserve_source_image: true, permissions: {edit: true}});
          var res = pick(url);
          waitsFor(function() { return res.done; });
          runs(function() {
            expect(res.error).toEqual(undefined);
            expect(requests('POST').length).toEqual(0);
            expect(res.image && res.image.get('id')).toEqual('1_9103');
            expect(res.image && res.image.get('preserve_source_image')).toEqual(true);
          });
        });

        it('prefers a matching picture the user can edit', function() {
          pictureGrabber.setup(button, controller);
          var url = 'https://example.com/both-4.png';
          push_image('1_9104', url, {permissions: {edit: false}});
          push_image('1_9105', url, {permissions: {edit: true}});
          expect_put('1_9105', {id: '1_9105', url: url, preserve_source_image: true, permissions: {edit: true}});
          var res = pick(url);
          waitsFor(function() { return res.done; });
          runs(function() {
            expect(res.error).toEqual(undefined);
            expect(requests('POST').length).toEqual(0);
            expect(requests('PUT').length).toEqual(1);
            expect(res.image && res.image.get('id')).toEqual('1_9105');
            expect(res.image && res.image.get('preserve_source_image')).toEqual(true);
          });
        });

        it('tries a match of unknown ownership before one known not to be editable', function() {
          pictureGrabber.setup(button, controller);
          var url = 'https://example.com/mixed-7.png';
          push_image('1_9107', url, {permissions: {edit: false}});
          push_image('1_9108', url);
          // the unknown one turns out to be someone else's too
          expect_put('1_9108', {id: '1_9108', url: url, permissions: {edit: false}});
          var posted = expect_post(url, '1_9118');
          var res = pick(url);
          waitsFor(function() { return res.done; });
          runs(function() {
            expect(res.error).toEqual(undefined);
            expect(requests('PUT').length).toEqual(1);
            expect(posted.preserve).toEqual(true);
            expect(res.image && res.image.get('id')).toEqual('1_9118');
          });
        });

        it('reuses someone else\'s picture as it is when it already keeps its source', function() {
          pictureGrabber.setup(button, controller);
          var url = 'https://example.com/kept-5.png';
          push_image('1_9106', url, {permissions: {edit: false}, preserve_source_image: true, content_type: 'image/png', license: {type: 'CC By'}});
          var res = pick(url);
          waitsFor(function() { return res.done; });
          runs(function() {
            expect(res.error).toEqual(undefined);
            expect(requests('PUT').length + requests('POST').length).toEqual(0);
            expect(res.image && res.image.get('id')).toEqual('1_9106');
          });
        });
      });

      it('stamps preserve_source_image on a user-chosen picture so speak mode cannot swap it', function() {
        pictureGrabber.setup(button, controller);
        var image = null;
        stub(contentGrabbers, 'save_record', function(img) {
          image = img;
          return RSVP.resolve();
        });
        var done = false;
        pictureGrabber.save_image_preview({
          url: valid_image(),
          license: {type: 'CC By'}
        }).then(function() { done = true; }, function() { done = true; });
        waitsFor(function() { return done; });
        runs(function() {
          expect(image).toNotEqual(null);
          expect(image.get('preserve_source_image')).toEqual(true);
        });
      });
    });
  });

  describe('searching for a picture', function() {
    it('should use the field value if a data-URI', function() {
      pictureGrabber.setup(button, controller);
      pictureGrabber.find_picture("data:image/png;base64,MA==");
      waitsFor(function() { return controller.get('image_preview'); });
      runs(function() {
        expect(controller.get('image_preview.url')).toEqual("data:image/png;base64,MA==");
      });
    });

    it('should request a proxy data-URI if value is a URL', function() {
      pictureGrabber.setup(button, controller);
      stub(persistence, 'ajax', function(url, args) {
        return RSVP.resolve({
          data: "data:image/png;aaa===",
          content_type: "image/png"
        });
      });
      pictureGrabber.find_picture("http://pics.com/cow.png");
      waitsFor(function() { return controller.get('image_preview'); });
      runs(function() {
        expect(controller.get('image_preview.url')).toEqual("data:image/png;aaa===");
      });
    });

    it('should search for results with a remote call otherwise', function() {
      var promise = null;
      stub(pictureGrabber, 'picture_search', function() {
        promise = easyPromise();
        return promise;
      });
      pictureGrabber.setup(button, controller);
      pictureGrabber.find_picture("cow");
      expect(controller.get('image_preview')).toEqual(null);
      expect(controller.get('image_search.term')).toEqual("cow");
      promise.resolve([{id: 1}, {id: 2}]);
      waitsFor(function() { return controller.get('image_search.previews'); });
      runs(function() {
        expect(controller.get('image_search.previews')).toEqual([{id:1},{id:2}]);
      });
    });

    it('should search protected libraries, including user_name reference', function() {
      controller.set('image_library', 'lessonpix');
      pictureGrabber.setup(button, controller);
      var searched = false;
      stub(pictureGrabber, 'protected_search', function(text, library, user_name, fallback) {
        searched = true;
        expect(text).toEqual('frog');
        expect(user_name).toEqual('bob');
        expect(library).toEqual('lessonpix');
        expect(fallback).toEqual(undefined);
        return RSVP.reject({});
      });
      pictureGrabber.find_picture('frog', 'bob');
      expect(searched).toEqual(true);
    });
  });

  describe('webcam snapshot', function() {
    beforeEach(function() {
      controller.set('webcam', null);
    });

    it('should request the camera and then set the stream', function() {
      pictureGrabber.setup(button, controller);
      var called = false;
      stashes.set('last_stream_id', null);
      stubNavigatorGetUserMedia({
        onLegacyCall: function(args, callback) {
          called = !!(callback && args.video === true);
        }
      });
      pictureGrabber.start_webcam();
      waitsFor(function() { return called && controller.get('webcam.stream'); });
      runs(function() {
        expect(called).toEqual(true);
        expect(controller.get('webcam.showing')).toEqual(true);
      });
    });

    it("should remember the last-selected webcam if there's a list", function() {
      pictureGrabber.setup(button, controller);
      var called = false;
      stashes.set('last_stream_id', 'abcdefg');

      stubNavigatorGetUserMedia({
        onLegacyCall: function(args) {
          called = !!(args.video && args.video.optional && args.video.optional[0] && args.video.optional[0].sourceId == 'abcdefg');
        }
      });
      pictureGrabber.start_webcam();
      waitsFor(function() { return called && controller.get('webcam.stream'); });
      runs(function() {
        expect(called).toEqual(true);
        expect(controller.get('webcam.showing')).toEqual(true);
      });
    });

    it("should correctly swap between streams", function() {
      stub(window, 'enumerateMediaDevices', function() {
        return RSVP.resolve([
          {kind: 'videoinput', id: 'aaa', label: 'cam 1'},
          {kind: 'audioinput', id: 'bbb', label: 'mic 1'},
          {kind: 'videoinput', id: 'ccc', label: 'cam 2'},
          {kind: 'videoinput', id: 'ddd', label: 'cam 3'}
        ]);
      });
      pictureGrabber.setup(button, controller);
      var activeStreamId = null;
      var stream = fakeRecorder();
      stashes.set('last_stream_id', null);
      var userMediaReady = pictureGrabber.user_media_ready.bind(pictureGrabber);
      stub(pictureGrabber, 'user_media_ready', function(mediaStream, streamId) {
        activeStreamId = streamId;
        return userMediaReady(mediaStream, streamId);
      });
      stubNavigatorGetUserMedia({stream: stream});
      pictureGrabber.start_webcam();
      waitsFor(function() { return controller.get('webcam.stream'); });
      runs(function() {
        expect(activeStreamId).toEqual(null);
        expect(controller.get('webcam.showing')).toEqual(true);
      });
      waitsFor(function() { return controller.get('webcam.video_streams'); });
      runs(function() {
        var videoStreams = controller.get('webcam.video_streams');
        expect(videoStreams.length).toEqual(3);
        expect(videoStreams.map(function(s) { return s.id; })).toEqual(['aaa', 'ccc', 'ddd']);
      });
      runs(function() {
        pictureGrabber.swap_streams();
      });
      waitsFor(function() { return activeStreamId == 'ccc'; });
      runs(function() {
        expect(stashes.get('last_stream_id')).toEqual('ccc');
      });
      runs(function() {
        pictureGrabber.swap_streams();
      });
      waitsFor(function() { return activeStreamId == 'ddd'; });
      runs(function() {
        expect(stashes.get('last_stream_id')).toEqual('ddd');
      });
      runs(function() {
        pictureGrabber.swap_streams();
      });
      waitsFor(function() { return activeStreamId == 'aaa'; });
      runs(function() {
        expect(stashes.get('last_stream_id')).toEqual('aaa');
      });
      runs(function() {
        pictureGrabber.swap_streams();
      });
      waitsFor(function() { return activeStreamId == 'ccc'; });
      runs(function() {
        expect(stashes.get('last_stream_id')).toEqual('ccc');
      });
    });

    it("should correctly swap between streams even when starting on a different-than-first stream", function() {
      stub(window, 'enumerateMediaDevices', function() {
        return RSVP.resolve([
          {kind: 'videoinput', id: 'aaa', label: 'cam 1'},
          {kind: 'audioinput', id: 'bbb', label: 'mic 1'},
          {kind: 'videoinput', id: 'ccc', label: 'cam 2'},
          {kind: 'videoinput', id: 'ddd', label: 'cam 3'}
        ]);
      });
      pictureGrabber.setup(button, controller);
      var activeStreamId = null;
      var stream = fakeRecorder();
      stashes.set('last_stream_id', 'ccc');
      var userMediaReady = pictureGrabber.user_media_ready.bind(pictureGrabber);
      stub(pictureGrabber, 'user_media_ready', function(mediaStream, streamId) {
        activeStreamId = streamId;
        return userMediaReady(mediaStream, streamId);
      });
      stubNavigatorGetUserMedia({stream: stream});
      pictureGrabber.start_webcam();
      waitsFor(function() { return activeStreamId == 'ccc' && controller.get('webcam.stream'); });
      runs(function() {
        expect(controller.get('webcam.showing')).toEqual(true);
      });
      waitsFor(function() { return controller.get('webcam.video_streams'); });
      runs(function() {
        var videoStreams = controller.get('webcam.video_streams');
        expect(videoStreams.length).toEqual(3);
        expect(videoStreams.map(function(s) { return s.id; })).toEqual(['aaa', 'ccc', 'ddd']);
      });
      runs(function() {
        pictureGrabber.swap_streams();
      });
      waitsFor(function() { return activeStreamId == 'ddd'; });
      runs(function() {
        expect(stashes.get('last_stream_id')).toEqual('ddd');
      });
      runs(function() {
        pictureGrabber.swap_streams();
      });
      waitsFor(function() { return activeStreamId == 'aaa'; });
      runs(function() {
        expect(stashes.get('last_stream_id')).toEqual('aaa');
      });
      runs(function() {
        pictureGrabber.swap_streams();
      });
      waitsFor(function() { return activeStreamId == 'ccc'; });
      runs(function() {
        expect(stashes.get('last_stream_id')).toEqual('ccc');
      });
      runs(function() {
        pictureGrabber.swap_streams();
      });
      waitsFor(function() { return activeStreamId == 'ddd'; });
      runs(function() {
        expect(stashes.get('last_stream_id')).toEqual('ddd');
      });
    });

    it('should correctly toggle the webcam', function() {
      stub(document, 'querySelector', function(lookup) {
        if(lookup == '#webcam_canvas') {
          return fakeCanvas();
        }
      });
      pictureGrabber.setup(button, controller);
      controller.set('image_preview', {});
      controller.set('webcam', {snapshot: true, stream: fakeRecorder()});
      expect(controller.get('webcam.stream')).not.toEqual(null);
      pictureGrabber.toggle_webcam();
      expect(controller.get('image_preview')).toEqual(null);
      expect(controller.get('webcam.snapshot')).toEqual(false);
      expect(controller.get('webcam.stream')).not.toEqual(null);

      pictureGrabber.toggle_webcam();
      expect(controller.get('image_preview.url')).toEqual('picture');
      expect(controller.get('webcam.snapshot')).toEqual(true);
      expect(controller.get('image_preview.editor')).toEqual(null);
    });

    it('should stop the webcam on clear', function() {
      pictureGrabber.setup(button, controller);
      var mr = fakeRecorder();
      mr.state = 'recording';
      controller.set('webcam', {stream: mr});
      pictureGrabber.clear();
      expect(mr.stopped).toEqual(true);
      expect(controller.get('webcam')).toEqual(null);
    });
  });

  describe('size_image', function() {
    var small = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAMgAAADICAYAAACtWK6eAAAABmJLR0QA/wD/AP+gvaeTAAAACXBIWXMAAAsTAAALEwEAmpwYAAAAB3RJTUUH4AIMFB0sPB1WqQAAAB1pVFh0Q29tbWVudAAAAAAAQ3JlYXRlZCB3aXRoIEdJTVBkLmUHAAAA+klEQVR42u3b0QnAIAxF0ej+O+sEfohiwJwzwoPbQEsjAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACKaibYMmwpEPbCsKlAxGFXgXAnDtsKRBz2raGbADzhMq6HjV0QEAgIBBAICAQEAg94BbnmQyEuCHjC5VwR2wpEJHYVCP4HEQjHodgSAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAr0yqXwscCyzAvgAAAABJRU5ErkJggg==";
    var bigger = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAZAAAAGQCAYAAACAvzbMAAAABmJLR0QA/wD/AP+gvaeTAAAACXBIWXMAAAsTAAALEwEAmpwYAAAAB3RJTUUH4AIMFB03tnifRQAAAB1pVFh0Q29tbWVudAAAAAAAQ3JlYXRlZCB3aXRoIEdJTVBkLmUHAAAFnklEQVR42u3dwWpcVRjA8X+tKZSodCPEdCEoSPcuxa0rX8JF8Q3c+SB20Qdx46J0130VURSapOCmqAFraePinqHT0NKZmnRu0t8P7mYmOedwJ7nf/c6555sCAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADgpF2YSRvAGfhnh+MuVR9VV6rH1dEKf4cXqwfVr9W/TiHM39tOASdwE3I8QLxffVN9Xh1Wj17Sxla1Xd2qvq32VugDEEA4445GAPh4BIG/qs+qL6qra7Z1eQSR29W7I/j8skIAAuCMZR4Lu9XN6qfqTnW3ejiCyzrHw/G7d0ZbN0fbz+sTgDNup7reNO10PCA8WSN4PO9n90bbO04zwPnKPHaqG9X+msFinaCyP/rYkYkAnK/M4+AVM451MpIDmQjA+co8Dk4h63jRcSATgXm56BSwhq1xAf+y+rr6YLx+dIoX80Xb7zQtqO9X96t/mvaYAHAGXGt6Mmqv01nzWGVaa2+M4ZqPAzbrLaeANWw37fHY7fVv7ltkIrtjDNs+DhBAmLflqam/xvG8996UcQCDneiscud/qak8yVzu/BeZ0GH1R2pnAczWYu3jXq+2w/ykj4djLNZCYINMYbGKK02FEa+ObGSThQ0XGdHVMaYrPh4QQJivx03TRQubXHNY7vswj/KCAMKsHTXPiriPUuYdBBAABBAABBAAEEAAEEAAEEAAEEAAEEBg2YWm7wKZm60UUgQBhFm72LNFFDddymRhO1+KBhujGi+reFDdqi43VeW9tOFs6N+mKry3xtgAmKlF8cKvqrttvhrv3TGWqxsOZiADgRXu+Peq2z1bVHFTDsdY9pbGqCYWvGbWQHiZ5Qvzu+N43ntvyjgAAYT/cee/39PvKH+dmdDR6HsumRAAK9qqdqvrS0HkqHrS6a13LLe9P/rebZ6PFQPwggxgYae6UR30+hbOD0afOy8YEwBnxM7IBg5OKRN5cix4XD8WPAA4B5nIfqczjfVktC3zADjHmcjeS7KIdTKOxbEn84D5UgaC/5uJ/F3drz5sKi3yW/Vn9V7r7TNa7Df5ufp9tPtD9V3TFJbMA+Ac2qquVZ9WnzTtEr/X+lNW98bvfjLaupanrWC27ETnJDKRR9WPS68dVp+P43C8/7IAtN1U2+r7nu4wX+7DZkGY6TQEnKRL1UfVlerxChf/C03TqQ+qX5umsgBwU+LGBgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIDT9B/PzNxb/B7kowAAAABJRU5ErkJggg==";

    it('should resolve with an image object', function() {
      queue_promise(pictureGrabber.size_image(small).then(function(res) {
        expect(res.width).toEqual(200);
        expect(res.url).toNotEqual(null);
      }, function() { expect(true).toEqual(false); }));
    });

    it('should do nothing if a url', function() {
      queue_promise(pictureGrabber.size_image("http://www.example.com/pic.png").then(function(res) {
        expect(res.url).toEqual("http://www.example.com/pic.png");
        expect(res.width).toEqual(undefined);
      }, function() { expect(true).toEqual(false); }));
    });

    it('should resize if a data uri larger than the default size', function() {
      queue_promise(pictureGrabber.size_image(bigger).then(function(res) {
        expect(res.width).toEqual(300);
        expect(res.url).toNotEqual(null);
      }, function() { expect(true).toEqual(false); }));
    });

    it('should not resize if a data uri smaller than the default size', function() {
      queue_promise(pictureGrabber.size_image(small).then(function(res) {
        expect(res.width).toEqual(200);
        expect(res.url).toNotEqual(null);
      }, function() { expect(true).toEqual(false); }));
    });
  });

  describe('save_image', function() {
    it('should create and save an image record for the data uri', function() {
      queryLog.defineFixture({
        method: 'POST',
        type: 'image',
        compare: function(s) { debugger; return s.get('data_url') == 'data:image/png;base64,MA=='; },
        response: RSVP.resolve({image: {id: '123', url: null, pending: true}})
      });
      stub(contentGrabbers, 'save_record', function(img) {
        return RSVP.resolve(img);
      });
      var record = null;
      pictureGrabber.save_image('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAYAAACNbyblAAAAHElEQVQI12P4//8/w38GIAXDIBKE0DHxgljNBAAO9TXL0Y4OHwAAAABJRU5ErkJggg==').then(function(res) {
        record = res;
      }, function(err) {
        debugger;
      });
      waitsFor(function() { return record; });
      runs(function() {
        expect(record.get('height')).toEqual(5);
        expect(record.get('content_type')).toEqual('image/png');
        expect(record.get('url')).toNotEqual(undefined);
      });
    });
  });

  describe('word_art', function() {
    it('should set the correct parameters', function() {
      var controller = EmberObject.create();
      editManager.controller = controller;
      contentGrabbers.pictureGrabber.controller = controller;
      contentGrabbers.pictureGrabber.word_art('bacon');
      expect(editManager.stashedImage).toEqual({word: 'bacon'});
      expect(editManager.controller.get('image_preview')).toEqual({
        editor: true,
        word_editor: true,
        hc: true,
        license: {
          type: 'CC By',
          copyright_notice_url: 'https://creativecommons.org/licenses/by/3.0/us/',
          author_name: 'LingoLinq',
          author_url: 'https://www.lingolinq.com',
          uneditable: true
        }
      });
      expect(controller.get('image_preview')).toEqual({
        editor: true,
        word_editor: true,
        hc: true,
        license: {
          type: 'CC By',
          copyright_notice_url: 'https://creativecommons.org/licenses/by/3.0/us/',
          author_name: 'LingoLinq',
          author_url: 'https://www.lingolinq.com',
          uneditable: true
        }
      });
    });
  });

  describe("picture_search", function() {
    it('should call the correct library lookup', function() {
      var library = null;
      stub(contentGrabbers.pictureGrabber, 'open_symbols_search', function(str) {
        library = 'open_symbols';
        return RSVP.resolve([]);
      });
      stub(contentGrabbers.pictureGrabber, 'flickr_search', function(str) {
        library = 'flickr';
        return RSVP.resolve([]);
      });
      stub(contentGrabbers.pictureGrabber, 'public_domain_image_search', function(str) {
        library = 'public_domain';
        return RSVP.resolve([]);
      });
      stub(contentGrabbers.pictureGrabber, 'pixabay_search', function(str, type) {
        library = 'pixabay_' + type;
        return RSVP.resolve([]);
      });
      stub(contentGrabbers.pictureGrabber, 'protected_search', function(str, lib) {
        library = 'protected_' + lib;
        return RSVP.resolve([]);
      });
      stub(contentGrabbers.pictureGrabber, 'openclipart_search', function(str) {
        library = 'openclipart';
        return RSVP.resolve([]);
      });
      contentGrabbers.pictureGrabber.picture_search('chicken_nuggets', 'bacon');
      expect(library).toEqual('open_symbols');
      contentGrabbers.pictureGrabber.picture_search('flickr', 'bacon');
      expect(library).toEqual('flickr');
      contentGrabbers.pictureGrabber.picture_search('public_domain', 'bacon');
      expect(library).toEqual('public_domain');
      contentGrabbers.pictureGrabber.picture_search('pixabay_photos', 'bacon');
      expect(library).toEqual('pixabay_photo');
      contentGrabbers.pictureGrabber.picture_search(null, 'bacon');
      expect(library).toEqual('open_symbols');
      contentGrabbers.pictureGrabber.picture_search('pixabay_vectors', 'bacon');
      expect(library).toEqual('pixabay_vector');
      contentGrabbers.pictureGrabber.picture_search('lessonpix', 'bacon');
      expect(library).toEqual('protected_lessonpix');
      contentGrabbers.pictureGrabber.picture_search('openclipart', 'bacon');
      expect(library).toEqual('openclipart');
      contentGrabbers.pictureGrabber.picture_search('open_symbols', 'bacon');
      expect(library).toEqual('open_symbols');
    });

    it('should pass user_name and fallback parameters to protected_search', function() {
      var called = false;
      stub(contentGrabbers.pictureGrabber, 'protected_search', function(text, library, user_name, locale, fallback) {
        called = true;
        expect(text).toEqual('rabbit');
        expect(user_name).toEqual('stacey');
        expect(library).toEqual('lessonpix');
        expect(locale).toEqual(null);
        expect(fallback).toEqual(true);
        return RSVP.resolve([]);
      });
      contentGrabbers.pictureGrabber.picture_search('lessonpix', 'rabbit', 'stacey', null, true);
      expect(called).toEqual(true);
    });
  });

  describe("protected_search", function() {
    it('should make the correct query', function() {
      var u = LingoLinq.store.createRecord('user', { protected_image_token: 'token'});
      LingoLinq.store.createRecord('image');
      app_state.set('currentUser', u);
      stub(persistence, 'ajax', function(url, opts) {
        expect(url).toEqual("/api/v1/search/protected_symbols?library=somewhere&q=hat&user_name=");
        return RSVP.resolve([
          {a: 1, image_url: '/api/v1/users/something/lessonpix'},
          {b: 1, image_url: '/api/v1/users/something/lessonpix2'}
        ]);
      });
      var result = null;
      contentGrabbers.pictureGrabber.protected_search('hat', 'somewhere').then(function(res) {
        result = res;
      });
      waitsFor(function() { return result; });
      runs(function() {
        expect(result).toEqual([
          {a: 1, image_url: '/api/v1/users/something/lessonpix?user_token=token'},
          {b: 1, image_url: '/api/v1/users/something/lessonpix2?user_token=token'}
        ]);
      });
    });

    it('should error on error', function() {
      stub(persistence, 'ajax', function(url, opts) {
        return RSVP.reject();
      });
      var error = null;
      contentGrabbers.pictureGrabber.protected_search('heart', 'chicken').then(null, function(err) {
        error = err;
      });
      waitsFor(function() { return error; });
      runs(function() {
        expect(error).toEqual('invalid search');
      });
    });

    it('should include user_name if defined', function() {
      var u = LingoLinq.store.createRecord('user', { protected_image_token: 'token'});
      LingoLinq.store.createRecord('image');
      app_state.set('currentUser', u);
      stub(persistence, 'ajax', function(url, opts) {
        expect(url).toEqual("/api/v1/search/protected_symbols?library=somewhere&q=hat&user_name=jason");
        return RSVP.resolve([
          {a: 1, image_url: '/api/v1/users/something/lessonpix'},
          {b: 1, image_url: '/api/v1/users/something/lessonpix2'}
        ]);
      });
      var result = null;
      contentGrabbers.pictureGrabber.protected_search('hat', 'somewhere', 'jason').then(function(res) {
        result = res;
      });
      waitsFor(function() { return result; });
      runs(function() {
        expect(result).toEqual([
          {a: 1, image_url: '/api/v1/users/something/lessonpix?user_token=token'},
          {b: 1, image_url: '/api/v1/users/something/lessonpix2?user_token=token'}
        ]);
      });
    });

    it('should fall back to the default search on error if fallback is allowed', function() {
      var u = LingoLinq.store.createRecord('user', {user_token: 'token'});
      LingoLinq.store.createRecord('image');
      app_state.set('currentUser', u);
      stub(persistence, 'ajax', function(url, opts) {
        expect(url).toEqual("/api/v1/search/protected_symbols?library=somewhere&q=hat&user_name=jason");
        return RSVP.reject();
      });
      stub(contentGrabbers.pictureGrabber, 'open_symbols_search', function(text) {
        expect(text).toEqual('hat');
        return RSVP.resolve([
          {a: 1, image_url: 'http://www.example.com/pic.png'}
        ]);
      });
      var result = null;
      contentGrabbers.pictureGrabber.protected_search('hat', 'somewhere', 'jason', null, true).then(function(res) {
        result = res;
      });
      waitsFor(function() { return result; });
      runs(function() {
        expect(result).toEqual([
          {a: 1, image_url: 'http://www.example.com/pic.png'}
        ]);
      });
    });

    it('should not fall back if fallback is not allowed', function() {
      var u = LingoLinq.store.createRecord('user', {user_token: 'token'});
      LingoLinq.store.createRecord('image');
      app_state.set('currentUser', u);
      stub(persistence, 'ajax', function(url, opts) {
        expect(url).toEqual("/api/v1/search/protected_symbols?library=somewhere&q=hat&user_name=jason");
        return RSVP.reject();
      });
      var result = null;
      contentGrabbers.pictureGrabber.protected_search('hat', 'somewhere', 'jason', null, false).then(function(res) {
        result = res;
      }, function(err) { result = err; });
      waitsFor(function() { return result; });
      runs(function() {
        expect(result).toEqual('invalid search');
      });
    });
  });
});
