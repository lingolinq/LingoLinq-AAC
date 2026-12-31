import { isTesting } from '@ember/debug';
import Service, { inject as service } from '@ember/service';
import EmberObject from '@ember/object';
import { later as runLater, cancel, run, schedule } from '@ember/runloop';
import { set as emberSet, get as emberGet } from '@ember/object';
import RSVP from 'rsvp';
// import $ from 'jquery';
import i18n from '../utils/i18n';
import boardImportNotice, { lostContactMessage } from '../utils/board_import_notice';
import LingoLinq from '../app';
import editManager from '../utils/edit_manager';
import lingoLinqExtras from '../utils/extras';
import modal from '../utils/modal';
import capabilities from '../utils/capabilities';
import Utils from '../utils/misc';
import progress_tracker from '../utils/progress_tracker';
import { board_view_route } from '../utils/board_view';
import boardKeyFromInput from '../utils/board-key-from-input';
import { begin_pending_image, finish_pending_image } from '../utils/pending_image';
import { begin_pending_media, finish_pending_media, is_cancelled } from '../utils/pending_media';

let appStateService;
let stashesService;
let persistenceService;

// Whether the user may change an image, from what the server sent: 'editable' when
// permissions.edit is true; 'not_editable' when it sent permissions without that (permissable
// writes only granted actions, so someone who cannot edit gets {user_id, view: true});
// 'unknown' when there are none (images loaded with a board, records not yet saved).
var image_edit_state = function(img) {
  var permissions = img.get('permissions');
  if(!permissions) { return 'unknown'; }
  return permissions.edit === true ? 'editable' : 'not_editable';
};

var contentGrabbers = Service.extend({
  boardImportStatus: service('board-import-status'),
  appState: service('app-state'),
  stashes: service('stashes'),
  persistence: service('persistence'),
  init() {
    this._super(...arguments);
    appStateService = this.appState;
    stashesService = this.stashes;
    persistenceService = this.persistence;
    window.cg = this;
  },
  inferImageContentType: function(url, previewContentType, forceContentType) {
    if(forceContentType) { return forceContentType; }
    if(previewContentType) { return previewContentType; }
    if(!url || typeof url !== 'string') { return null; }
    if(url.match(/^data:/)) {
      return url.split(/;/)[0].split(/:/)[1] || null;
    }
    var path = url.split(/\?/)[0].toLowerCase();
    if(path.match(/\.svg$/)) { return 'image/svg+xml'; }
    if(path.match(/\.png$/)) { return 'image/png'; }
    if(path.match(/\.jpe?g$/)) { return 'image/jpeg'; }
    if(path.match(/\.gif$/)) { return 'image/gif'; }
    if(path.match(/\.webp$/)) { return 'image/webp'; }
    return 'image/png';
  },
  formatUploadError: function(err) {
    err = err || {};
    if(err.error && typeof err.error === 'string') { return err.error; }
    if(err.ref) {
      var ref = err.ref;
      if(ref.errors && ref.errors[0]) {
        var e0 = ref.errors[0];
        if(e0.detail) { return e0.detail; }
        if(e0.title) { return e0.title; }
      }
      if(ref.payload && ref.payload.error) { return ref.payload.error; }
      if(ref.error) { return ref.error; }
      if(ref.message) { return ref.message; }
    }
    if(err.message) { return err.message; }
    if(typeof err === 'string') { return err; }
    return i18n.t('unexpected_error', "unexpected error");
  },

  setup: function(button, controller) {
    this.controller = controller;
    pictureGrabber.setup(button, controller);
    soundGrabber.setup(button, controller);
    boardGrabber.setup(button, controller);
    linkGrabber.setup(button, controller);
  },
  clear: function() {
    pictureGrabber.clear();
    soundGrabber.clear();
    boardGrabber.clear();
    linkGrabber.clear();
  },
  unlink: function() {
    pictureGrabber.controller = null;
    pictureGrabber.button = null;
    soundGrabber.controller = null;
    soundGrabber.button = null;
    soundGrabber.recordings_controller = null;
    boardGrabber.controller = null;
    boardGrabber.button = null;
  },
  save_record: function(object) {
    var _this = this;
    var promise = new RSVP.Promise(function(resolve, reject) {
      if((object.get('url') || "").match(/^data:/)) {
        object.set('data_url', object.get('url'));
        // Keep url as data URL so backend receives it (JsonApi stores in ButtonImage.data for persistence).
        // Only clear after create if we need to trigger client upload flow.
      }
      var original = object;
      var original_url = object.get('url');

      // Persisted images must not be saved with a changed URL – the server creates a
      // new id and Ember Data cannot mutate RecordIdentifier.
      if(object.constructor.modelName === 'image' && !object.get('isNew') && original_url && !original_url.match(/^data:/)) {
        var urlChange = object.changedAttributes && object.changedAttributes().url;
        if(urlChange) {
          object = LingoLinq.store.createRecord('image', {
            url: object.get('url'),
            content_type: object.get('content_type'),
            width: object.get('width'),
            height: object.get('height'),
            hc: object.get('hc'),
            external_id: object.get('external_id'),
            search_term: object.get('search_term'),
            button_label: object.get('button_label'),
            preserve_source_image: true,
            license: object.get('license'),
            protected: object.get('protected'),
            protected_source: object.get('protected_source'),
            finding_user_name: object.get('finding_user_name')
          });
          original = object;
          original_url = object.get('url');
        }
      }
      
      // For images with URLs (not data URLs), check for duplicates before saving
      // This prevents Ember Data ID conflicts when the same image URL is saved multiple times
      // (e.g. multiple buttons with the same label getting the same suggested image in parallel)
      if(object.constructor.modelName === 'image' && original_url && !original_url.match(/^data:/)) {
        var normalized_url = persistenceService.normalize_url(original_url);
        var pendingMap = _this.get('_pendingImageSavesByUrl');
        if(!pendingMap) {
          _this.set('_pendingImageSavesByUrl', {});
          pendingMap = _this.get('_pendingImageSavesByUrl');
        }

        var pendingRecordMap = _this.get('_pendingImageRecordByUrl');
        if(!pendingRecordMap) {
          _this.set('_pendingImageRecordByUrl', {});
          pendingRecordMap = _this.get('_pendingImageRecordByUrl');
        }
        var existingPending = pendingMap[normalized_url];
        var weAreFirst = !existingPending;
        if(!weAreFirst) {
          if(object.get('isNew') && pendingRecordMap[normalized_url] !== object) {
            LingoLinq.store.unloadRecord(object);
          }
          existingPending.then(function(rec) {
            resolve(rec);
          }, function(err) {
            reject({error: _this.formatUploadError(err), ref: err});
          });
          return;
        }
        var deferred = RSVP.defer();
        pendingMap[normalized_url] = deferred.promise;
        pendingRecordMap[normalized_url] = object;

        // Already-saved record with same URL: use it (no need to save again). When this record
        // keeps its picture, only one the user can edit, or one of unknown ownership that keeps
        // its picture too: the server ignores changes from someone who cannot edit a record, and
        // board-loaded images carry no permissions (copy-on-write, save_image_preview).
        var keeps_source = !!object.get('preserve_source_image');
        var can_share = function(img) {
          if(!keeps_source) { return true; }
          var state = image_edit_state(img);
          return state === 'editable' || (state === 'unknown' && !!img.get('preserve_source_image'));
        };
        var existing_saved = LingoLinq.store.peekAll('image').find(function(img) {
          var img_url = img.get('url');
          return img_url && persistenceService.normalize_url(img_url) === normalized_url &&
                 !img.get('isNew') && !img.get('isDeleted') &&
                 img.get('id') !== object.get('id') && can_share(img);
        });

        if(existing_saved) {
          if(object.get('isNew')) {
            LingoLinq.store.unloadRecord(object);
          }
          delete pendingMap[normalized_url];
          delete pendingRecordMap[normalized_url];
          deferred.resolve(existing_saved);
          resolve(existing_saved);
          return;
        }

        // We're the first for this URL: save and resolve when done. The same-URL waiters handle
        // a rejection; without any, this keeps it from reaching RSVP's error hook.
        deferred.promise.then(null, function() { });

        object.save().then(function(saved) {
          // A picture picked by URL is created pending, with an upload form for this record,
          // unless the server already stores that URL (Uploader.valid_remote_url?). Only this
          // record's own form: the time-windowed meta below may be another create's. A failed
          // upload leaves the record pending rather than failing the save, which offline sync
          // would retry by creating another record (persistence.js sync, save_record).
          var _take = window.lingoLinqExtras && window.lingoLinqExtras.upload_params_take;
          var remote_upload = _take ? _take(saved.get('id')) : null;
          var uploaded = !remote_upload ? RSVP.resolve(saved) : _this.upload_saved_record(saved, remote_upload, original_url).then(null, function(err) {
            console.warn("image upload failed, asking the server to fetch it", saved.get('id'), err);
            return _this.ask_server_to_fetch(saved, err); // in the reopen below the grabbers
          });
          return uploaded.then(function(saved) {
            delete pendingMap[normalized_url];
            delete pendingRecordMap[normalized_url];
            deferred.resolve(saved);
            resolve(saved);
          });
        }, function(err) {
          delete pendingMap[normalized_url];
          delete pendingRecordMap[normalized_url];
          var wrapped = {error: 'record failed to save', ref: err};
          deferred.reject(wrapped);
          reject(wrapped);
        });
        return;
      }

      object.save().then(function(object) {
        if(!object.get('url') && object.get('data_url')) {
          object.set('url', object.get('data_url'));
        }
          // Trigger the S3 upload on the PRESENCE of upload params, not on the
          // `pending` flag. The server hands back `remote_upload` params exactly when
          // a client upload is required, but its create response serializes
          // `image.pending` as null even then (the pending flag is set just after the
          // response is built), so gating on `object.get('pending')` skipped the
          // upload entirely and stranded the image with no url — showing locally from
          // the data URL, then vanishing on reload. [Server-side: json_api/image.rb
          // build_json emits pending from settings_for, which is null at create time
          // while `meta.remote_upload` (image.pending_upload?) is already set — worth
          // reconciling, tracked separately.]
          //
          // Params come from the deterministic per-record store keyed by THIS image's
          // exact id (captured at response time — no timer, no shared-slot race);
          // consumed on read. The time-windowed meta slot is only a fallback, and
          // only when the server also flagged `pending`, so a stale slot entry from a
          // previous create can't trigger a spurious upload.
          var _take = window.lingoLinqExtras && window.lingoLinqExtras.upload_params_take;
          var _rup = _take ? _take(object.get('id')) : null;
          var meta = _rup ? {remote_upload: _rup} : (object.get('pending') ? persistenceService.meta(object.constructor.modelName, null) : null);
        if(meta && meta.remote_upload) {
          _this.upload_saved_record(object, meta.remote_upload, original_url).then(resolve, reject);
        } else if(object.get('pending')) {
          // Server flagged pending but handed us no upload params to work with.
          return reject({error: 'remote_upload parameters required'});
        } else {
          resolve(object);
        }
      }, function(err) { reject({error: "record failed to save", ref: err}); });
    });
    return promise;
  },
  // Uploads a just-created record's picture to S3 with the form the server sent for it, from its
  // data URL or else fetched through the proxy from original_url; resolves with the record.
  upload_saved_record: function(object, remote_upload, original_url) {
    var _this = this;
    var get_data_url = RSVP.resolve(object.get('data_url'));
    if(!object.get('data_url') && original_url) {
      get_data_url = persistenceService.ajax('/api/v1/search/proxy?url=' + encodeURIComponent(original_url), { type: 'GET'
      }).then(function(data) {
        return data.data;
      }, function(err) { if(err && typeof err === 'object') { err.from_proxy = true; } return RSVP.reject(err); }); // ask_server_to_fetch
    }
    return get_data_url.then(function(data_url) {
      remote_upload.data_url = data_url;
      remote_upload.blob = object.get('blob');
      return _this.upload_to_remote(remote_upload).then(function(data) {
        if(data.confirmed) {
          object.set('url', data.url);
          object.set('pending', false);
          return object;
        } else {
          return RSVP.reject({error: "upload not confirmed"});
        }
      });
    });
  },
  upload_to_remote: function(params, extra) {
    var _this = this;
    var promise = new RSVP.Promise(function(resolve, reject) {
      extra = extra || {};
      var fd = new FormData();
      for(var idx in params.upload_params) {
        fd.append(idx, params.upload_params[idx]);
      }
      var blobForFile = null;
      if(params.blob) {
        blobForFile = params.blob;
      } else if(params.data_url) {
        blobForFile = _this.data_uri_to_blob(params.data_url);
      }
      if(blobForFile) {
        // S3 POST policies bind the object Content-Type. Browsers often use
        // application/octet-stream (or "") for .obf/.obz and other extensions;
        // without matching the signed type the upload returns 403.
        var signedType = params.upload_params['Content-Type'] || params.upload_params['content-type'];
        if(signedType && blobForFile.type !== signedType) {
          blobForFile = new Blob([blobForFile], {type: signedType});
        }
        fd.append('file', blobForFile);
      }

      persistenceService.ajax({
        // post_url is the SigV4-signed regional S3 endpoint; upload_url is the
        // canonical global-style object URL other code matches self.url against,
        // so it can't also be the POST target. Fall back for older cached data.
        url: params.post_url || params.upload_url,
        type: 'POST',
        data: fd,
        processData: false,  // tell jQuery not to process the data
        contentType: false   // tell jQuery not to set contentType
      }).then(function(data) {
        var method = params.success_method || 'GET';
        var ajaxOpts = {url: params.success_url, type: method};
        if(extra.success_post_json && typeof extra.success_post_json === 'object' && Object.keys(extra.success_post_json).length > 0) {
          ajaxOpts.contentType = 'application/json; charset=UTF-8';
          ajaxOpts.dataType = 'json';
          ajaxOpts.data = JSON.stringify(extra.success_post_json);
          ajaxOpts.type = 'POST';
        }
        persistenceService.ajax(ajaxOpts).then(function(data) {
          resolve(data);
        }, function(err) {
          reject({error: "upload not completed"});
        });
      }, function(err) {
        reject({error: "upload failed"});
      });
    });
    return promise;
  },
  upload_for_processing: function(file, url, params, progressor, uploadOpts) {
    uploadOpts = uploadOpts || {};
    var blob = uploadOpts.blob;
    var successPostJson = uploadOpts.success_post_json;
    var data_uri = null;

    var canUseNativeBlob = file && typeof Blob !== 'undefined' &&
      (file instanceof Blob || (typeof File !== 'undefined' && file instanceof File));
    var useBlob = !!(blob && canUseNativeBlob);

    var prep = null;
    if(useBlob) {
      prep = persistenceService.ajax(url, {
        type: 'POST',
        data: params
      });
    } else {
      var generate_data_uri = window.cg.read_file(file);
      prep = generate_data_uri.then(function(data) {
        data_uri = data.target.result;
        return persistenceService.ajax(url, {
          type: 'POST',
          data: params
        });
      });
    }

    var upload = prep.then(function(meta) {
      if(useBlob) {
        meta.remote_upload.blob = blob;
      } else {
        meta.remote_upload.data_url = data_uri;
      }
      meta.remote_upload.success_method = 'POST';
      return window.cg.upload_to_remote(meta.remote_upload, {success_post_json: successPostJson});
    });

    var progress = upload.then(function(data) {
      if(data.progress) {
        return new RSVP.Promise(function(resolve, reject) {
          var trackId = progress_tracker.track(data.progress, function(event) {
            progressor.set('progress', event);
            if(event.status == 'errored') {
              progressor.set('status', {errored: true});
              reject({error: 'processing failed'});
            } else if(event.status == 'finished') {
              progressor.set('status', {finished: true});
              resolve(event.result);
            }
          }, progressor.get('trackingImport') ? { error_wait: 5000, give_up_after: 10 * 60 * 1000 } : undefined); // the server keeps importing while we are offline
          progressor.set('track_id', trackId);
        });
      } else {
        return RSVP.reject({error: 'not confirmed'});
      }
    });

    return progress;
  },
  data_uri_to_blob: function(data_uri) {
    var pre = data_uri.split(/;/)[0];
    var type = pre.split(/:/)[1];
    var binary = atob(data_uri.split(',')[1]);
    var array = [];
    for(var i = 0; i < binary.length; i++) {
        array.push(binary.charCodeAt(i));
    }
    return new Blob([new Uint8Array(array)], {type: type});
  },
  file_dropped: function(id, type, file) {
    /* `board_controller` is written by three routes (routes/board/index.js:124,
       routes/user/board-detail.js:551, routes/user/board-alt/index.js:115) and released by
       NOTHING, so by the time a drop lands here it can hold a controller from a board the user
       has since left -- or nothing at all, since the slot has no declared default and this
       method is reached from a module-scope `document` drop listener (:3214) never removed.
       In production the clause that actually fires is `!ctrl`: all three writers store an
       owner-singleton route controller, destroyed only at app teardown. The destroy clauses are
       defensive and cover the test-teardown shape; they are not known to be reachable in a
       running app. Note the guard does NOT help a slot holding a stale-but-live controller --
       that needs a release at the three write sites, which is a separate unit.

       The `.send()` below is what OPENS the button-settings modal, and that modal is what
       consumes `droppedFile` (components/button-settings.js:140, controllers/button-settings.js:41).
       So bailing without clearing would strand the file: the next time button settings opened
       for ANY button, the stale drop would be applied to it. Clear, then bail. */
    var ctrl = this.board_controller;
    if(!ctrl || ctrl.isDestroyed || ctrl.isDestroying || typeof ctrl.send !== 'function') {
      this.droppedFile = null;
      return;
    }

    this.droppedFile = {
      type: type,
      file: file
    };

    var state = type == 'image' ? 'picture' : 'sound';
    ctrl.send('buttonSelect', id, state);
    var _this = this;
    runLater(function() {
      _this.check_for_dropped_file();
    }, 100);
  },
  check_for_dropped_file: function() {
    var drop = this.droppedFile;
    this.droppedFile = null;
    if(drop) {
      if(drop.file.url) {
        pictureGrabber.web_image_dropped(drop);
      } else {
        if(drop.type == 'image') {
          pictureGrabber.file_selected(drop.file);
        } else {
          soundGrabber.file_selected(drop.file);
        }
      }
    }
  },
  // Browser File.type is often empty on Windows/WSL, or video/mp4 for .m4a.
  // MIME-only matching then alerts "No valid sound found" on a real upload.
  looks_like_audio: function(file) {
    if(!file) { return false; }
    var mime = (file.type || '').toLowerCase();
    if(mime.indexOf('audio/') === 0 || mime === 'application/ogg') { return true; }
    var name = (file.name || file.localURL || '').split('?')[0].toLowerCase();
    return /\.(mp3|mp2|mpga|wav|m4a|m4b|aac|ogg|oga|opus|flac|weba|aiff|aif|wma|mid|midi)$/.test(name);
  },
  file_selected: function(type, files) {
    var image = null, sound = null, board = null, video = null, zip = null;
    for(var idx = 0; idx < files.length; idx++) {
      var mime = (files[idx].type || '');
      var filename = (files[idx].name || '');
      if(!image && mime.match(/^image/)) {
        image = files[idx];
      } else if(!sound && this.looks_like_audio(files[idx])) {
        sound = files[idx];
      } else if(!video && mime.match(/^video/)) {
        video = files[idx];
      } else {
        if(!board && filename.match(/\.(obf|obz)$/)) {
          board = files[idx];
        }
        if(!zip && filename.match(/\.zip$/)) {
          zip = files[idx];
        }
      }
    }
    if(type == 'image' || type == 'avatar' || type == 'badge') {
      if(image) {
        pictureGrabber.file_selected(image, type);
      } else {
        alert(i18n.t('no_valid_image_found', "No valid image found"));
      }
    } else if(type == 'sound') {
      if(sound) {
        soundGrabber.file_selected(sound);
      } else {
        alert(i18n.t('no_valid_sound_found', "No valid sound found"));
      }
    } else if(type == 'video') {
      if(video) {
        videoGrabber.file_selected(video);
      } else {
        alert(i18n.t('no_valid_video_found', "No valid video found"));
      }
    } else if(type == 'board') {
      boardGrabber.file_selected(board);
    } else if(type == 'recording') {
      soundGrabber.recording_selected(zip || sound);
    } else if(type == 'log') {
      if(window.cg.log_controller) {
        window.cg.log_controller.send('import', files[0]);
      }
    } else {
      alert(i18n.t('bad_file', "bad file"));
    }
  },
  file_pasted: function(type, items) {
    var image = null;
    for(var idx = 0; idx < items.length; idx++) {
      if(!image && items[idx].type.match(/^image/)) {
        image = items[idx];
      }
    }
    if(type == 'image' && image) {
      pictureGrabber.file_selected(image.getAsFile());
    }
  },
  content_dropped: function(button_id, dataTransfer) {
    if(!appStateService.get('edit_mode') || !dataTransfer) { return; }
    // board-detail AND board-alt apply a dropped image DIRECTLY to the button (upload +
    // change_button, no settings modal, a spinner on the button meanwhile) -- see
    // apply_dropped_image_to_button. board-alt joined 2026-10-02; other routes keep the modal flow.
    var on_board_detail = /board-detail|board-alt/.test('' + (appStateService.get('current_route') || ''));
    if(dataTransfer.files && dataTransfer.files.length > 0) {
      var files = dataTransfer.files;
      var image = null, sound = null;
      for(var idx = 0; idx < files.length; idx++) {
        var mime = (files[idx].type || '');
        if(!image && mime.match(/^image/)) {
          image = files[idx];
        } else if(!sound && this.looks_like_audio(files[idx])) {
          sound = files[idx];
        }
      }
      if(image) {
        if(on_board_detail) { window.cg.apply_dropped_image_to_button(button_id, image); }
        else { window.cg.file_dropped(button_id, 'image', image); }
      } else if(sound) {
        window.cg.file_dropped(button_id, 'sound', sound);
      } else {
        alert(i18n.t('no_valid_files', "No valid images or sounds found"));
      }
    } else if(dataTransfer.items && dataTransfer.items.length > 0) {
      var found = false;
      var promises = [];
      var results = {};
      var lookup_promise = function(type, item) {
        return new RSVP.Promise(function(res, rej) {
          item.getAsString(function(str) {
            results[type] = str;
            res();
          });
        });
      };
      for(var idx = 0; idx < dataTransfer.types.length; idx++) {
        if(!found && dataTransfer.types[idx] == 'text/uri-list') {
          found = true;
          promises.push(lookup_promise('url', dataTransfer.items[idx]));
        }
        if(dataTransfer.types[idx] == 'text/html') {
          found = true;
          promises.push(lookup_promise('html', dataTransfer.items[idx]));
        }
      }
      RSVP.all_wait(promises).then(function(res) {
        if(results.html) {
          var pieces = results.html.split(/<\s*img/);
          if(pieces.length > 1) {
            var match = pieces[1].match(/src\s*=\s*['"]([^'"]+)/);
            if(match && match[1]) {
              results.url = match[1];
            }
          }
        }
        if(results.url) {
          if(on_board_detail) { window.cg.apply_dropped_image_to_button(button_id, {url: results.url}); }
          else { window.cg.file_dropped(button_id, 'image', {url: results.url}); }
        }
      });
      if(!found) {
        alert(i18n.t('unrecognized_drop_type', "Unrecognized drop type"));
      }
    } else {
      alert(i18n.t('unrecognized_drop_type', "Unrecognized drop type"));
    }
  },
  apply_dropped_image_to_button: function(button_id, image_or_url) {
    // Direct image apply for board-detail AND board-alt edit mode (board-alt since 2026-10-02):
    // upload the dropped image, then set it via editManager.change_button (updates the grid,
    // marks the board edited, re-renders) with NO settings modal. A spinner covers the button
    // until it settles and a failure says so (drop_spinner_*, end of this file). image_or_url is
    // a File (dropped image file) or {url} (image dragged from another page/tab).
    if(!button_id || !image_or_url) { return RSVP.reject(); }
    drop_spinner_show(button_id);
    // Board Save waits for this upload (utils/save_after_media.js), and a cancelled one applies
    // nothing (utils/pending_media.js).
    // The token sits on a placeholder for the button: the drop shows its own spinner (not the
    // button's pending flag), and looking the button up would tie the drop to the open board.
    var dropToken = begin_pending_media({id: button_id}, 'pending_image', 'user');
    var url_promise = image_or_url.url ? RSVP.resolve(image_or_url.url) : window.cg.read_file(image_or_url).then(function(data) {
      return data.target.result; // data URL
    });
    return url_promise.then(function(url) {
      var content_type = url.match(/^data:/) ? url.split(/;/)[0].split(/:/)[1] : null;
      var preview = { url: url, content_type: content_type, protected: false };
      return pictureGrabber.save_image_preview(preview).then(function(image) {
        if(image && image.set) { image.set('source_url', url); }
        if(is_cancelled(dropToken)) { return image; }
        editManager.change_button(button_id, {
          image: image,
          image_id: image.get('id'),
          _picked_display_url: (image.get('url') || url), _media_landing: dropToken
        });
        return image;
      });
    }).then(function(image) {
      drop_spinner_clear(button_id);
      finish_pending_media(dropToken, 'landed');
      return image;
    }, function() {
      drop_spinner_clear(button_id);
      finish_pending_media(dropToken, 'failed');
      modal.error(i18n.t('upload_failed', "Upload failed"));
      return null; // handled here: content_dropped, the caller, does not catch
    });
  },
  read_file: function(file, type) {
    return new RSVP.Promise(function(resolve, reject) {
      var reader = new FileReader();
      var _this = this;
      reader.onloadend = function(data) {
        run(function() {
          if(type == 'blob') {
            var blob = new Blob([new Uint8Array(data.target.result)], { type: file.type });
            resolve(blob);
          } else {
            resolve(data);
          }
        });
      };
      if(type != 'blob') {
        reader.readAsDataURL(file);
      } else {
        reader.readAsArrayBuffer(file);
      }
    });
  },
  save_pending: function() {
    soundGrabber.save_pending();
    var _this = this;
    // the returned promise isn't saying everything is done saving, just that
    // essential information held in an iframe in the settings modal.
    return editManager.get_edited_image().then(function(data) {
      pictureGrabber.edited_image_data = data;
      pictureGrabber.save_pending();
      return {ready: true};
    }, function() {
      pictureGrabber.edited_image_data = null;
      pictureGrabber.save_pending();
      return RSVP.resolve({ready: true});
    });
  },
  capture_types: function() {
    var res = {};
    if(navigator.device && navigator.device.capture && navigator.device.capture.captureAudio) {
      if(capabilities.subsystem != 'Kindle') {
        res.audio = true;
      }
    }
    if(navigator.device && navigator.device.capture && navigator.device.capture.captureImage) {
      res.image = true;
    }
    if(navigator.device && navigator.device.capture && navigator.device.capture.captureVideo) {
      if(capabilities.subsystem != 'Kindle') {
        res.video = true;
      }
    }
    return res;
  },
  file_type_extensions: {
    'image/png': '.png',
    'image/svg+xml': '.svg',
    'image/gif': '.gif',
    'image/icon': '.ico',
    'image/x-icon': '.ico',
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/tiff': '.tif',
    'image/x-tiff': '.tif',
    'audio/mpeg2': '.mp2',
    'audio/mpeg': '.mp3',
    'audio/mp3': '.mp3',
    'audio/midi': '.mid',
    'audio/x-mid': '.mid',
    'audio/x-midi': '.mid',
    'audio/x-mpeg': '.mp2',
    'audio/mpeg3': '.mp3',
    'audio/x-mpeg3': '.mp3',
    'audio/wav': '.wav',
    'audio/x-wav': '.wav',
    'audio/ogg': '.oga',
    'audio/flac': '.flac',
    'audio/webm': '.webm',
    'video/webm': '.webm',
    'video/quicktime': '.mov',
    'video/mp4': '.mp4',
    'video/mpeg4': '.mp4',
    'video/3gpp': '.3gp',
    'video/x-msvideo': '.avi',
    'video/x-ms-wmv': '.wmv',
    'text/json': '.json',
    'application/json': '.json'
  }
});
var pictureGrabber = EmberObject.extend({
  setup: function(button, controller) {
    this.controller = controller;
    this.button = button;
    var _this = this;
    runLater(function() {
      button.findContentLocally().then(function() {
        var image = button.get('image');
        if(image) {
          image.check_for_editable_license();
        }
      });
    });
    _this.controller.addObserver('image_preview', _this, _this.default_image_preview_license);
  },
  default_size: 300,
  size_image: function(data_url, stored_size) {
    var _this = this;
    return new RSVP.Promise(function(resolve, reject) {
      if(data_url.match(/^http/)) { return resolve({url: data_url}); }
      else if(data_url.match(/image\/gif/)) { return resolve({url: data_url}); }
      if(!window.scratch_canvas) {
        window.scratch_canvas = document.createElement('canvas');
      }
      var max_size = stored_size || _this.default_size;
      window.scratch_canvas.width = max_size;
      window.scratch_canvas.height = max_size;

      var context = window.scratch_canvas.getContext('2d');
      var img = document.createElement('img');
      var result = null;
      var canvas = window.scratch_canvas;
      img.onload = function() {
        run(function() {
          if(img.width < max_size && img.height < max_size && data_url.match(/^data/)) {
            return resolve({url: data_url, width: img.width, height: img.height});
          }
          var pct = img.width / img.height;
          var width = canvas.width, height = canvas.height, x = 0, y = 0;
          // TODO: is it actually good to have them all square? some button dimensions
          // would actually prefer non-square buttons if possible...
          if(pct > 1.0) {
            var diff = canvas.height - (canvas.height / pct);
            y = diff / 2.0;
            height = canvas.height - diff;
          } else {
            var diff = canvas.width - (canvas.width * pct);
            x = diff / 2.0;
            width = canvas.width - diff;
          }
          context.clearRect(0, 0, canvas.width, canvas.height);
          context.drawImage(img, x, y, width, height);
          try {
            // Optimize storage/bandwidth: photographs (webcam captures, uploaded
            // photos) compress ~10-15x smaller as JPEG than as PNG, and an
            // un-optimized 700KB+ data URL both slows the S3 upload and bloats the
            // board-save payload (which can exceed the 4MB request limit). If the
            // source is fully opaque we backfill the letterbox white and export JPEG;
            // if it has any transparency (line-art symbol PNGs) we keep PNG so we
            // never flatten alpha to black. Alpha is probed by drawing the SOURCE
            // stretched to fill a tiny canvas (no letterbox), so the contain-fit
            // canvas's anti-aliased transparent margins can't be misread as source
            // transparency (that false positive kept opaque photos as PNG). size_image
            // only runs on same-origin data: URLs (http/gif bypass above) so
            // getImageData is not tainted; any read error falls back to lossless PNG.
            //
            // Opacity alone is NOT sufficient to justify JPEG: a logo, screenshot or
            // line-art symbol drawn on an opaque white background is fully opaque but
            // is exactly the content JPEG ruins (ringing around hard edges). So the
            // same probe also counts DISTINCT COLOURS — a photograph fills a 24x24
            // sample with many unique values, while flat-colour artwork collapses to a
            // handful. Only opaque AND photographic images take the lossy path;
            // everything else stays lossless PNG.
            var srcHasAlpha = false;
            var srcIsPhotographic = false;
            try {
              var probe = document.createElement('canvas');
              probe.width = 24; probe.height = 24;
              var pctx = probe.getContext('2d');
              pctx.drawImage(img, 0, 0, 24, 24);
              var pd = pctx.getImageData(0, 0, 24, 24).data;
              var colors = {};
              var color_count = 0;
              for(var ai = 0; ai < pd.length; ai += 4) {
                if(pd[ai + 3] < 250) { srcHasAlpha = true; break; }
                // Quantize to 5 bits/channel so photographic noise/gradients don't
                // count as thousands of "colours" while flat fills still collapse.
                var q = ((pd[ai] >> 3) << 10) | ((pd[ai + 1] >> 3) << 5) | (pd[ai + 2] >> 3);
                if(!colors[q]) { colors[q] = true; color_count++; }
              }
              // 576 sampled pixels; >64 distinct quantized colours reads as a photo.
              srcIsPhotographic = color_count > 64;
            } catch(e) { srcHasAlpha = true; }
            if(srcHasAlpha || !srcIsPhotographic) {
              result = canvas.toDataURL('image/png');
            } else {
              // Paint white behind the existing pixels so JPEG's opaque letterbox
              // reads white, not black, then export at quality 0.82.
              context.globalCompositeOperation = 'destination-over';
              context.fillStyle = '#fff';
              context.fillRect(0, 0, canvas.width, canvas.height);
              context.globalCompositeOperation = 'source-over';
              result = canvas.toDataURL('image/jpeg', 0.82);
            }
          } catch(e) { }
          if(result) {
            resolve({url: result, width: canvas.width, height: canvas.height});
          } else {
            resolve({url: data_url});
          }
        });
      };
      img.onready = img.onload;
      img.onerror = function() {
        run(function() {
          resolve({url: data_url});
        });
      };
      img.src = data_url;
      if(img.width) {
        img.onload();
      }
    });
  },
  web_image_dropped: function(drop) {
    var _this = this;
    var sizer = pictureGrabber.size_image(drop.file.url);
    sizer.then(function(res) {
      var url = res.url;
      drop.file.url = url;
      _this.controller.set('model.image_field', drop.file.url);
      _this.find_picture(drop.file.url);
    });
  },
  file_selected: function(file, type) {
    var _this = this;
    var reader = null;
    if(file && file.localURL) {
      // large data URLs seem to barf on iOS when drawing to a canvas or as an img src
      reader = RSVP.resolve({target: {result: file.localURL}});
    } else {
      reader = window.cg.read_file(file);
    }
    var size = null;
    if(type == 'avatar' && window.cg.avatar_result) {
      window.cg.avatar_result(true, 'loading');
      if(window.cg.avatar_result.size) {
        size = window.cg.avatar_result.size;
      }
    } else if(type == 'badge' && window.cg.badge_result) {
      window.cg.badge_result(true, 'loading');
    }
    var sizer = reader.then(function(data) {
      window.result = data.target.result;
      return pictureGrabber.size_image(data.target.result, size);
    });

    var force_data_url = sizer.then(function(res) {
      if(res.url && res.url.match(/^data/)) {
        return RSVP.resolve(res);
      } else {
        return window.cg.read_file(file).then(function(data) {
          res.url = data.target.result;
          return RSVP.resolve(res);
        });
      }
    });

    force_data_url.then(function(res) {
      var url = res.url;
      if(type == 'avatar' || type == 'badge') {
        var content_type = (url.split(/:/)[1] || "").split(/;/)[0];
        var image = LingoLinq.store.createRecord('image', {
          url: url,
          content_type: content_type,
          width: res.width || pictureGrabber.default_size,
          height: res.height || pictureGrabber.default_size,
          avatar: (type == 'avatar'),
          badge: (type == 'badge'),
          license: {
            type: 'private'
          }
        });
        window.cg.save_record(image).then(function(res) {
          if(type == 'avatar' && window.cg.avatar_result) {
            window.cg.avatar_result(true, res);
          } else if(type == 'badge' && window.cg.badge_result) {
            window.cg.badge_result(true, res);
          } else {
            console.error("nothing to handle successful image upload");
          }
        }, function(err) {
          if(type == 'avatar' && window.cg.avatar_result) {
            window.cg.avatar_result(false, err);
          } else if(type == 'badge' && window.cg.badge_result) {
            window.cg.badge_result(false, err);
          } else {
            console.error("nothing to handle failed avatar upload");
          }
        });
      } else {
        _this.controller.set('image_preview', {
          url: url,
          name: file.name,
          editor: null
        });
      }
    });
  },
  clear: function() {
    this.clear_image_preview();
    var controller = this.controller;
    if(!controller || controller.isDestroyed || controller.isDestroying) { return; }
    controller.set('image_search', null);
    var stream = controller.get('webcam.stream');
    if(stream && stream.stop) {
      stream.stop();
    } else if(stream && stream.getTracks) {
      stream.getTracks().forEach(function(track) {
        if(track.stop) {
          track.stop();
        }
      });
    }
    controller.set('webcam', null);
    controller.set('webcam', null);
    var vid = document.getElementById('webcam_video');
    if(vid) { vid.srcObject = null; vid.removeAttribute('src'); }
    var upload = document.getElementById('image_upload');
    if(upload) { upload.value = ''; }
  },
  clear_image_preview: function() {
    var controller = this.controller;
    if(!controller || controller.isDestroyed || controller.isDestroying) { return; }
    controller.set('image_preview', null);
  },
  normalize_preview_license: function(preview) {
    var license = preview && preview.license;
    if(license && typeof license === 'object' && typeof license.type === 'string') {
      return {
        type: license.type,
        copyright_notice_url: license.copyright_notice_url || preview.copyright_notice_url || preview.license_url,
        source_url: license.source_url || preview.source_url,
        author_name: license.author_name || preview.author,
        author_url: license.author_url || preview.author_url,
        uneditable: license.uneditable !== false
      };
    }
    return {
      type: (typeof license === 'string' && license) || 'private',
      copyright_notice_url: preview.license_url || preview.copyright_notice_url,
      source_url: preview.source_url,
      author_name: preview.author,
      author_url: preview.author_url,
      uneditable: true
    };
  },
  default_image_preview_license: function() {
    var user = appStateService.get('currentUser');
    if(user && this.controller.get('image_preview')) {
      if(!this.controller.get('image_preview.license')) {
       this.controller.set('image_preview.license', {type: 'private'});
      }
      if(!this.controller.get('image_preview.license.author_name') && this.controller.get('image_preview.license')) {
        this.controller.set('image_preview.license.author_name', user.get('user_name'));
      }
      if(!this.controller.get('image_preview.license.author_url') && this.controller.get('image_preview.license')) {
        this.controller.set('image_preview.license.author_url', user.get('profile_url'));
      }
    }
  },
  pick_preview: function(preview) {
    var license = this.normalize_preview_license(preview);

    // Validate URLs - ensure we have a valid image URL
    var image_url = preview.image_url || preview.url || preview.thumbnail_url;
    var save_url = preview.to_save_url || image_url;

    // Verify we have a valid HTTP(S) URL
    if(!image_url || !image_url.match(/^https?:\/\//)) {
      console.error('Invalid image URL in pick_preview:', preview);
      return; // Don't set preview with invalid URL
    }

    this.controller.set('image_preview', {
      url: image_url,
      save_url: save_url,
      search_term: this.controller.get('image_search.term'),
      hc: preview.hc,
      external_id: preview.external_id || preview.id,
      protected: preview.protected,
      protected_source: preview.protected_source,
      finding_user_name: preview.finding_user_name,
      content_type: preview.content_type,
      width: preview.width,
      height: preview.height,
      license: license
    });
  },
  find_picture: function(text, user_name, locale) {
    if(text && (text.match(/^http/))) {
      var _this = this;
      _this.controller.set('image_search', null);
      persistenceService.ajax('/api/v1/search/proxy?url=' + encodeURIComponent(text), { type: 'GET'
      }).then(function(data) {
        _this.controller.set('image_preview', {
          url: data.data,
          content_type: data.content_type,
          source_url: text
        });
      }, function(xhr, message) {
        var error = i18n.t('image_not_available', "Image retrieval failed unexpectedly.");
        if(message && message.error == "not online") {
          error = i18n.t('not_online_image_proxy', "Cannot retrieve image, please connect to the Internet first.");
        }
        _this.controller.set('image_preview', {
          error: error
        });
      });
    } else if(text.match(/^data:/)) {
      this.controller.set('image_preview', {
        url: text
      });
      this.controller.set('image_search', null);
    } else {
      this.controller.set('image_preview', null);
      this.controller.set('image_search', {term: text});
      var _this = this;
      if(!persistenceService.get('online')) {
        _this.controller.set('image_search.error', i18n.t('not_online_image_search', "Cannot search, please connect to the Internet first."));
        return;
      }
      if(this.controller.get('show_library_options')) {
        var safe = this.controller.get('safe_search');
        var skin = this.controller.get('skin_preference');
      }
      _this.picture_search(this.controller.get('image_library'), text, user_name, locale, null, safe, skin).then(function(data) {
        _this.controller.set('image_search.previews', data);
        _this.controller.set('image_search.previews_loaded', true);
      }, function(err) {
        _this.controller.set('image_search.error', err);
      });
    }
  },
  picture_search: function(library, text, user_name, locale, fallback, safe, skin) {
    var _this = this;
    var search = _this.open_symbols_search;
    if(library == 'flickr') {
      search = _this.flickr_search;
    } else if(library == 'public_domain') {
      search = _this.public_domain_image_search;
    } else if(library == 'pixabay_photos') {
      search = function(str) { return _this.pixabay_search(str, 'photo'); };
    } else if(library == 'pixabay_vectors') {
      search = function(str) { return _this.pixabay_search(str, 'vector'); };
    } else if(library == 'giphy_asl') {
      search = function(str) { return _this.protected_search(str, 'giphy_asl', user_name, locale, fallback); };
    } else if(library == 'giphy') {
      search = function(str) { return _this.protected_search(str, 'giphy', user_name, locale, fallback); };
    } else if(library == 'lessonpix') {
      search = function(str) { return _this.protected_search(str, library, user_name, locale, fallback); };
    } else if(library == 'openclipart') {
      search = _this.openclipart_search;
    } else if(library == 'pcs') {
      text = text + " premium_repo:pcs"
//      search = function(str) { return _this.open_symbols_search(str, 'pcs'); }
    } else if(library == 'symbolstix') {
      text = text + " premium_repo:symbolstix"
    }
    return search(text, user_name, locale, safe).then(function(data) {
      skin = skin || 'default';
      var which_skin = null;
      if((skin && skin != 'default') || appStateService.get('currentUser.preferences.skin')) {
        var s = (skin && skin != 'default') ? skin : appStateService.get('currentUser.preferences.skin');
        which_skin = LingoLinq.Board.which_skinner(s);
      }
      data.forEach(function(img) {
        // Always set to_save_url to preserve the original URL
        if(!img.to_save_url) {
          img.to_save_url = img.url || img.image_url;
        }

        if(img.skins) {
          if(skin && skin != 'default') {
            img.image_url = LingoLinq.Board.skinned_url(img.image_url, which_skin);
          } else if(appStateService.get('currentUser.preferences.skin')) {
            // show the skinned url, but when saving, save the original_url
            img.to_save_url = img.image_url;
            img.image_url = LingoLinq.Board.skinned_url(img.image_url, which_skin);
          }
          img.thumbnail_url = img.image_url;
          // show the personalized url
        }
      }); 
      return data;
    });
  },
  protected_search: function(text, library, user_name, locale, fallback) {
    user_name = user_name || (this.controller && this.controller.get('board.user_name')) || '';
    var _this = this;
    return persistenceService.ajax('/api/v1/search/protected_symbols?library=' + encodeURIComponent(library) + '&q=' + encodeURIComponent(text) + '&user_name=' + encodeURIComponent(user_name), { type: 'GET'
    }).then(function(data) {
      data.forEach(function(img) {
        img.image_url = LingoLinq.Image.personalize_url(img.image_url, appStateService.get('currentUser.protected_image_token'), appStateService.get('referenced_user.preferences.skin'));
      });
      return data;
    }, function(xhr, message) {
      if(fallback) {
        return _this.open_symbols_search(text, user_name, locale);
      } else {
        message = message || {error: 'invalid search'};
        return RSVP.reject(message.error);
      }
    });
  },
  open_symbols_search: function(text, user_name, locale, safe) {
    var path = '/api/v1/search/symbols?q=' + encodeURIComponent(text);
    if(user_name) {
      path = path + '&user_name=' + encodeURIComponent(user_name);
    }
    if(!safe) { 
      path = path + '&safe=0';
    }
    path = path + "&locale=" + (locale || 'en');
    return persistenceService.ajax(path, { type: 'GET'
    }).then(function(data) {
      return data;
    }, function(xhr, message) {
      var error = i18n.t('image_not_available', "Image retrieval failed unexpectedly.");
      if(message && message.error == "not online") {
        error = i18n.t('not_online_image_search', "Cannot search, please connect to the Internet first.");
      }
      return RSVP.reject(error);
    });
  },
  flickr_search: function(text) {
    if(!window.flickr_key) {
      return RSVP.reject(i18n.t('flickr_not_configured', "Flickr hasn't been properly configured for %app_name%"));
    }
    // https://api.flickr.com/services/rest/?method=flickr.photos.search&api_key=5b397c920edee06dafeb630957e0a99e&text=cat&safe_search=2&media=photos&extras=license%2C+owner_name&format=json&nojsoncallback=1
    return persistenceService.ajax('https://api.flickr.com/services/rest/?method=flickr.photos.search&api_key=' + window.flickr_key + '&text=' + text + '&safe_search=1&media=photos&license=2%2C3%2C4%2C5%2C6%2C7&extras=license%2C+owner_name&format=json&nojsoncallback=1', { type: 'GET'
    }).then(function(data) {
      var res = [];

      var licenses = {
        '1': {name: 'CC By_NC-SA', url: 'https://creativecommons.org/licenses/by-nc-sa/2.0/'},
        '2': {name: 'CC By_NC', url: 'https://creativecommons.org/licenses/by-nc/2.0/'},
        '3': {name: 'CC By_NC-ND', url: 'https://creativecommons.org/licenses/by-nc-nd/2.0/'},
        '4': {name: 'CC By', url: 'https://creativecommons.org/licenses/by/2.0/'},
        '5': {name: 'CC By-SA', url: 'https://creativecommons.org/licenses/by-sa/2.0/'},
        '6': {name: 'CC By-ND', url: 'https://creativecommons.org/licenses/by-nd/2.0/'},
        '7': {name: 'public domain', url: 'https://www.flickr.com/commons/usage/'}
      };

      (((data || {}).photos || {}).photo || []).forEach(function(photo) {
        var license = licenses[photo.license];
        if(license) {
          res.push({
            image_url: "https://farm" + photo.farm + ".staticflickr.com/" + photo.server + "/" + photo.id + "_" + photo.secret + "_n.jpg",
            thumbnail_url: "https://farm" + photo.farm + ".staticflickr.com/" + photo.server + "/" + photo.id + "_" + photo.secret + "_n.jpg",
            content_type: 'image/jpeg',
            license: license.name,
            author: photo.ownername,
            author_url: "https://www.flickr.com/people/" + photo.owner + "/",
            license_url: license.url,
            source_url: "https://www.flickr.com/photos/" + photo.id + "/",
            extension: 'jpg'
          });
        }
      });
      return res.slice(0, 20);
    }, function(xhr, message) {
      return i18n.t('image_not_available', "Image retrieval failed unexpectedly.");
    });
  },
  openclipart_search: function(text) {
    return persistenceService.ajax('https://openclipart.org/search/json/?query=' + text + '&amount=30', {type: 'GET'
    }).then(function(data) {
      var res = [];
      ((data || {}).payload || []).forEach(function(hit) {
        res.push({
          image_url: hit.svg.url,
          thumbnail_url: hit.svg.url,
          content_type: 'image/svg',
          width: hit.dimensions.png_thumb.width,
          height: hit.dimensions.png_thumb.height,
          license: 'public domain',
          author: hit.uploader,
          author_url: 'https://creativecommons.org/publicdomain/zero/1.0/',
          license_url: 'https://creativecommons.org/publicdomain/zero/1.0/',
          source_url: hit.detail_link,
          extension: 'svg'
        });
      });
      console.log(res);
      return res;
    }, function(xhr, message) {
      return i18n.t('image_not_available', "Image retrieval failed unexpectedly.");
    });
  },
  pixabay_search: function(text, filter) {
    if(!window.pixabay_key) {
      return RSVP.reject(i18n.t('pixabay_not_configured', "Pixabay hasn't been properly configured for %app_name%"));
    }
    var type = 'photo';
    if(filter == 'vector') { type = 'vector'; }
    return persistenceService.ajax('https://pixabay.com/api/?key=' + window.pixabay_key + '&q=' + text + '&image_type=' + type + '&per_page=30&safesearch=true', { type: 'GET'
    }).then(function(data) {
      var res = [];
      ((data || {}).hits || []).forEach(function(hit) {
        var content_type = 'image/jpeg';
        var ext = 'jpg';
        if(hit.webformatURL && hit.webformatURL.match(/png$/)) {
          content_type = 'image/png';
          ext = 'png';
        }
        res.push({
          image_url: hit.webformatURL,
          thumbnail_url: hit.previewURL || hit.webformatURL,
          content_type: content_type,
          width: hit.webformatWidth,
          height: hit.webformatHeight,
          license: 'public domain',
          author: 'unknown',
          author_url: 'https://creativecommons.org/publicdomain/zero/1.0/',
          license_url: 'https://creativecommons.org/publicdomain/zero/1.0/',
          source_url: hit.pageURL,
          extension: ext
        });
      });
      console.log(res);
      return res;
    }, function(xhr, message) {
      return i18n.t('image_not_available', "Image retrieval failed unexpectedly.");
    });
  },
  public_domain_image_search: function(text) {
    // https://en.wikipedia.org/w/api.php?action=query&titles=Albert%20Einstein&prop=images&format=json
    // https://en.wikipedia.org/w/api.php?action=query&prop=imageinfo&iiprop=extmetadata&titles=File:Albert%20Einstein%20(Nobel).png|File:Albert%20Einstein%27s%20exam%20of%20maturity%20grades%20(color2).jpg&format=json
    // https://www.googleapis.com/customsearch/v1?q=cat&cx=014949904870326116447%3Awlqrabmc6cu&rights=cc_publicdomain&safe=medium&searchType=image&key={YOUR_API_KEY}
    return persistenceService.ajax('https://www.googleapis.com/customsearch/v1?q=' + text + '&cx=014949904870326116447%3Awlqrabmc6cu&rights=cc_publicdomain&safe=medium&key=' + window.custom_search_key, { type: 'GET'
    }).then(function(data) {
      var res = [];
      console.log(data);
      (data.items || []).forEach(function(item) {
        console.log(item);
        var img = item.image || {};
        var cse = ((item.pagemap || {}).cse_image || [])[0] || {};
        var mime = item.mime;
        if(cse.src && cse.src.match(/\.jpe?g/)) {
          mime = 'image/jpeg';
        } else if(cse.src && cse.src.match(/\.png/)) {
          mime = 'image/png';
        }
        if(mime && cse.src) {
          res.push({
            image_url: "https://images.weserv.nl/?url=" + (cse.src || item.link).replace(/^https?:\/\//, ''),
            thumbnail_url: "https://images.weserv.nl/?url=" + (cse.src || item.link).replace(/^https?:\/\//, ''),
            license: 'public domain',
            content_type: mime,
            width: img.width,
            height: img.height,
            author: item.displayLink,
            author_url: item.formattedUrl || img.contextLink,
            license_url: 'https://creativecommons.org/publicdomain/zero/1.0/',
            source_url: item.formattedUrl || img.contextLink
          });
        }
      });
      return res;
    }, function(xhr, message) {
        return i18n.t('image_not_available', "Image retrieval failed unexpectedly.");
    });
  },
  edit_image_preview: function() {
    var preview = this.controller.get('image_preview');
    var _this = this;

    (new RSVP.Promise(function(resolve, reject) {
      if(preview.url.match(/^http/)) {
        persistenceService.ajax('/api/v1/search/proxy?url=' + encodeURIComponent(preview.url), { type: 'GET'
        }).then(function(data) {
          resolve(data.data);
        }, function(xhr, message) {
          reject({error: "couldn't retrieve image data"});
        });
      } else {
        resolve(preview.url);
      }
    })).then(function(url) {
      editManager.stash_image({url: url});
      _this.controller.set('image_preview.editor', true);
    });
  },
  clear_image: function() {
    this.controller.set('model.image', null);
    this.controller.set('model.image_id', null);
    this.clear();
    var button_id = this.controller.get('model.id');
    editManager.change_button(button_id, {
      'image': null,
      'image_id': null
    });
    this.controller.set('model.pending_image', false);
  },
  edit_image: function() {
    var image = this.controller.get('model.image');

    var _this = this;
    var sizer = pictureGrabber.size_image(image.get('url'));
    sizer.then(function(res) {
      var url = res.url;
      _this.controller.set('image_preview', {
        url: url,
        content_type: image.get('content_type'),
        name: "",
        license: image.get('license'),
        editor: null
      });
      _this.edit_image_preview();
    });
  },
  word_art: function(word) {
    var _this = this;
    editManager.stash_image({word: word});
    _this.controller.set('image_preview', {
      editor: true,
      word_editor: true,
      hc: true,
      license: {
        type: 'CC By',
        copyright_notice_url: 'https://creativecommons.org/licenses/by/3.0/us/',
        author_name: LingoLinq.app_name,
        author_url: 'https://www.lingolinq.com',
        uneditable: true
      }
    });
  },
  save_image: function(data_url) {
    var content_type = null;
    if(data_url.match(/^data:/)) {
      content_type = data_url.split(/;/)[0].split(/:/)[1];
    }

    var image_load = new RSVP.Promise(function(resolve, reject) {
      var i = new window.Image();
      i.onload = function() {
        resolve({
          width: i.width,
          height: i.height
        });
      };
      i.onerror = function() {
        reject({error: "image calculation failed"});
      };
      i.src = data_url;
    });

    var save_image = image_load.then(function(data) {
      var image = LingoLinq.store.createRecord('image', {
        url: data_url,
        content_type: content_type,
        width: data.width,
        height: data.height,
        license: {
          type: 'private'
        }
      });
      var _this = this;
      return window.cg.save_record(image);
    });
    return save_image;
  },
  save_image_preview: function(preview, force_content_type) {
    var _this = this;
    var previewUrl = preview.save_url || preview.url;
    if(previewUrl && !preview.content_type) {
      emberSet(preview, 'content_type', window.cg.inferImageContentType(previewUrl, preview.content_type, force_content_type));
    }
    if(preview.url.match(/^data:/)) {
      emberSet(preview, 'content_type', window.cg.inferImageContentType(preview.url, preview.content_type, force_content_type));
    }
    if(!preview.license || !preview.license.copyright_notice_url) {
      emberSet(preview, 'license', preview.license || {});
      var license_url = null;
      var license_type = preview.license.type;
      if(license_type && typeof license_type === 'object' && license_type.type) {
        license_type = license_type.type;
      }
      var licenses = LingoLinq.licenseOptions;
      for(var idx = 0; idx < licenses.length; idx++) {
        if(licenses[idx].id == license_type) {
          license_url = licenses[idx].url;
        }
      }
      emberSet(preview, 'license.copyright_notice_url', license_url);
    }
    var image_load;
    if(preview.width && preview.height) {
      image_load = RSVP.resolve({
        width: preview.width,
        height: preview.height
      });
    } else {
      image_load = new RSVP.Promise(function(resolve, reject) {
        var settled = false;
        var finish = function(fn, arg) {
          if(settled) { return; }
          settled = true;
          fn(arg);
        };
        var timer = runLater(function() {
          finish(reject, {error: i18n.t('image_calculation_failed', "image calculation failed")});
        }, 10000);
        var i = new window.Image();
        i.onload = function() {
          cancel(timer);
          finish(resolve, {
            width: i.width,
            height: i.height
          });
        };
        i.onerror = function() {
          cancel(timer);
          finish(reject, {error: i18n.t('image_calculation_failed', "image calculation failed")});
        };

        i.src = preview.save_url || preview.url;
      });
    }

    var button_id = _this.controller && _this.controller.get('model.id');
    var button = button_id ? editManager.find_button(button_id) : null;
    var label = button && button.label;
    var save_image = image_load.then(function(data) {
      var url = preview.save_url || preview.url;

      if(!url) {
        console.error('Invalid URL in save_image_preview: missing url', preview);
        return RSVP.reject({error: 'invalid image URL'});
      }

      // Data URLs (file upload, webcam) - save_record handles these by storing in data_url
      if(url.match(/^data:/)) {
        var image = LingoLinq.store.createRecord('image', {
          url: url,
          content_type: preview.content_type,
          width: data.width,
          height: data.height,
          hc: preview.hc,
          button_label: label || preview.suggestion,
          preserve_source_image: true,
          license: preview.license || {type: 'private'},
          protected: preview.protected,
          protected_source: preview.protected_source
        });
        return window.cg.save_record(image);
      }

      // Blob URLs (local file preview via File API) - fetch and convert to data URL before saving
      if(url.match(/^blob:/)) {
        return fetch(url).then(function(r) { return r.blob(); }).then(function(blob) {
          return new RSVP.Promise(function(resolve, reject) {
            var reader = new FileReader();
            reader.onloadend = function() {
              var dataUrl = reader.result;
              var image = LingoLinq.store.createRecord('image', {
                url: dataUrl,
                content_type: preview.content_type || blob.type,
                width: data.width,
                height: data.height,
                hc: preview.hc,
                button_label: label || preview.suggestion,
                preserve_source_image: true,
                license: preview.license || {type: 'private'},
                protected: preview.protected,
                protected_source: preview.protected_source
              });
              resolve(window.cg.save_record(image));
            };
            reader.onerror = function() { reject({error: 'invalid image URL'}); };
            reader.readAsDataURL(blob);
          });
        }, function() {
          return RSVP.reject({error: 'invalid image URL'});
        });
      }

      // HTTP/HTTPS URLs (symbol search, etc.)
      if(!url.match(/^https?:\/\//)) {
        console.error('Invalid URL in save_image_preview:', url, preview);
        return RSVP.reject({error: 'invalid image URL'});
      }

      var normalized_url = persistenceService.normalize_url(url);

      // When replacing a button symbol with a different URL, always create a new
      // Image record. Saving over the button's existing image id makes the server
      // assign a new id and Ember Data cannot mutate RecordIdentifier (47563→47566).
      var currentImage = button && button.get && button.get('image');
      var currentImageId = button && button.get && button.get('image_id');
      var forceNewRecord = false;
      if(currentImageId && currentImage && !currentImage.get('isNew')) {
        var priorNorm = persistenceService.normalize_url(currentImage.get('url') || '');
        if(priorNorm && priorNorm !== normalized_url) {
          forceNewRecord = true;
        }
      }

      // If a save for this URL is already in progress, wait for it (avoids duplicate records)
      var pendingMap = window.cg && window.cg.get('_pendingImageSavesByUrl');
      if(pendingMap && pendingMap[normalized_url]) {
        return pendingMap[normalized_url];
      }

      var save_new_image = function() {
        var image = LingoLinq.store.createRecord('image', {
          url: normalized_url,
          content_type: window.cg.inferImageContentType(normalized_url, preview.content_type, force_content_type),
          width: data.width,
          height: data.height,
          hc: preview.hc,
          external_id: preview.external_id,
          search_term: preview.search_term,
          button_label: label || preview.suggestion,
          preserve_source_image: true,
          license: _this.normalize_preview_license(preview),
          protected: preview.protected,
          protected_source: preview.protected_source,
          finding_user_name: preview.finding_user_name
        });
        return window.cg.save_record(image);
      };

      // Check if an image with this URL already exists (saved or in-flight), preferring one the
      // user can edit, then one of unknown ownership, then one they cannot edit. Never a placeholder
      // (utils/button.js: an incomplete record with a server id and no content_type; saving it is a 400)
      var matching_images = forceNewRecord ? [] : LingoLinq.store.peekAll('image').filter(function(img) {
        if(img.get('isDeleted')) { return false; }
        var img_url = img.get('url');
        if(!img_url || persistenceService.normalize_url(img_url) !== normalized_url) { return false; }
        return true;
      });
      var existing_image = matching_images.find(function(img) { return image_edit_state(img) === 'editable'; }) ||
        matching_images.find(function(img) { return image_edit_state(img) === 'unknown' && !img.get('incomplete'); }) ||
        matching_images.find(function(img) { return image_edit_state(img) === 'not_editable'; });
      // a placeholder-only match falls through to save_new_image below

      // The server ignores changes from someone who cannot edit an image (a library picture, or
      // another user's; images_controller#update), so their "keep my chosen picture" goes on a record
      // they own (copy-on-write), decided from the permissions the server sent, never from preserve_source_image
      // alone (omitted when false, json_api/image.rb). Offline, a record without them (loaded with a board) gets a copy too.
      if(existing_image && !existing_image.get('isNew') && (image_edit_state(existing_image) === 'not_editable' || (image_edit_state(existing_image) === 'unknown' && !persistenceService.get('online')))) {
        return existing_image.get('preserve_source_image') ? RSVP.resolve(existing_image) : save_new_image();
      }

      if(existing_image) {
        if(!existing_image.get('preserve_source_image')) {
          existing_image.set('preserve_source_image', true);
        }
        if(existing_image.get('isNew')) {
          return window.cg.save_record(existing_image);
        }
        if(preview.content_type && !existing_image.get('content_type')) {
          existing_image.set('content_type', preview.content_type);
        }
        if(data.width && !existing_image.get('width')) {
          existing_image.set('width', data.width);
        }
        if(data.height && !existing_image.get('height')) {
          existing_image.set('height', data.height);
        }
        if(preview.license && !existing_image.get('license')) {
          existing_image.set('license', preview.license);
        }
        var dirtyAttrs = existing_image.changedAttributes && existing_image.changedAttributes();
        // whether this save sends a preserve_source_image the server has not stored: set by this
        // pick, or left unsaved by an earlier one whose update failed
        var sends_preserve = !!(dirtyAttrs && dirtyAttrs.preserve_source_image);
        if(existing_image.get('hasDirtyAttributes') && !(dirtyAttrs && dirtyAttrs.url && !existing_image.get('isNew'))) {
          return existing_image.save().then(function() {
            if(image_edit_state(existing_image) === 'not_editable') {
              // A refused update answers without preserve_source_image, so the record would keep
              // the value sent and a later pick would reuse it as if the server had stored it
              if(sends_preserve) {
                LingoLinq.store.push({data: {id: existing_image.get('id'), type: 'image', attributes: {preserve_source_image: false}}});
              }
              return save_new_image();
            }
            return existing_image;
          });
        }
        if(dirtyAttrs && dirtyAttrs.url && !existing_image.get('isNew')) {
          // fall through to create a fresh record below
        } else {
          return RSVP.resolve(existing_image);
        }
      }

      return save_new_image();
    });
    return save_image;
  },
  set_alternate: function(alternate) {
    var _this = this;
    var img = _this.controller.get('model.image');
    var alts = img.get('alternates') || [];
    if(!alts.filter) { alts = []; }
    alts = alts.filter(function(a) { return a.library != alternate.library; });
    alts.push(alternate);
    img.set('alternates', alts);
    img.set('alternate_error', false);
    img.save().then(null, function() {
      img.set('alternate_error', true);
    });
  },
  resolveSavedImageRecord: function(image, pickedDisplayUrl) {
    var savedId = image && ((image.get && image.get('id')) || image.id);
    var usable = image && image.get && !image.isDestroyed;
    if(!usable && savedId) {
      image = LingoLinq.store.peekRecord('image', savedId);
    }
    if(!image || image.isDestroyed) {
      return null;
    }
    if(pickedDisplayUrl && (!image.get('url') || !String(image.get('url')).match(/^https?:\/\//))) {
      image.set('url', pickedDisplayUrl);
    }
    return image;
  },
  select_image_preview: function(url, force_content_type) {
    var preview = this.controller && this.controller.get('image_preview');
    if(!preview || (!preview.url && !preview.word_editor)) { return RSVP.resolve(); }
    if(this._activeImageSavePromise) {
      return this._activeImageSavePromise;
    }
    var _this = this;

    if(this.controller.get('image_preview.editor')) {
      if(!url) {
        // The recursive call starts the save and marks the button pending itself.
        if(_this.edited_image_data) {
          _this.select_image_preview(_this.edited_image_data);
        } else {
          editManager.get_edited_image().then(function(data) {
            _this.select_image_preview(data, 'image/png');
          }, function() {
          });
        }
        return this._activeImageSavePromise || RSVP.resolve();
      } else {
        emberSet(preview, 'url', url);
      }
    }
    // The settings modal can close, or open another button, before this save
    // settles (contentGrabbers.save_pending resolves first), so the pending
    // flag and the controller writes use what this save started from.
    var startController = this.controller;
    var pendingButton = startController.get('model');
    var pendingToken = begin_pending_image(pendingButton);
    var ownsController = function() {
      return _this.controller === startController && !startController.isDestroyed && !startController.isDestroying;
    };
    var save_image;
    try {
      save_image = this.save_image_preview(preview, force_content_type);
    } catch(err) {
      save_image = RSVP.reject(err);
    }
    var button_id = startController.get('model.id');
    this._activeImageSavePromise = save_image.then(function(image) {
      var pickedDisplayUrl = preview.save_url || preview.url || null;
      image = _this.resolveSavedImageRecord(image, pickedDisplayUrl);
      if(!image) {
        return RSVP.reject({error: i18n.t('image_unavailable_after_save', "image record unavailable after save")});
      }
      if(image.invalidateCachedDisplayUrls) {
        image.invalidateCachedDisplayUrls();
      }
      // The edit session this pick belonged to ended (utils/pending_media.js cancel_pending_media):
      // apply nothing, so a late picture never reaches a board that was discarded or saved without it.
      if(is_cancelled(pendingToken)) { return; }
      if(ownsController()) {
        _this.controller.set('fresh_picture_url', pickedDisplayUrl);
        _this.controller.set('model.image', image);
        _this.clear();
      }
      // Synchronously mirror the image onto board.buttons so persistence (which may
      // serialize before afterRender fires) sees the updated image_id immediately.
      var syncServerId = (image.get && image.get('id')) || image.id;
      editManager.change_button(button_id, {
        'image': image,
        'image_id': syncServerId,
        '_picked_display_url': pickedDisplayUrl, '_media_landing': pendingToken
      });
      // Defer to afterRender so Ember Data has finished processing the save response.
      // This ensures we use the server-assigned id (not the client id) when the server
      // returns a different id (e.g. due to RecordIdentifier handling).
      schedule('afterRender', function() {
        if(is_cancelled(pendingToken)) { return; }
        var serverId = image.get && image.get('id') || image.id;
        editManager.change_button(button_id, {
          'image': image,
          'image_id': serverId,
          '_picked_display_url': pickedDisplayUrl, '_media_landing': pendingToken
        });
        var board = editManager.controller && editManager.controller.get('model');
        var imgUrl = pickedDisplayUrl || (image.get && image.get('url')) || (image.url || '');
        if(!imgUrl || !imgUrl.match(/^https?:\/\//)) {
          imgUrl = (image.get && (image.get('best_url'))) || (image.url || '');
        }
        if(board && imgUrl && (imgUrl.match(/^https?:\/\//) || imgUrl.match(/^data:/) || imgUrl.match(/^blob:/))) {
          var urls = board.get('image_urls') || {};
          urls = Object.assign({}, urls, { [serverId]: imgUrl });
          board.set('image_urls', urls);
          var modelButtons = board.get('buttons') || [];
          for(var b = 0; b < modelButtons.length; b++) {
            if(modelButtons[b] && modelButtons[b].id == button_id) {
              modelButtons[b].image_id = serverId;
              break;
            }
          }
        }
      });
    }).then(null, function(err) {
      var errorMessage = window.cg.formatUploadError(err);
      lingoLinqExtras.track_error("upload failed: " + errorMessage);
      media_failure_notice(picture_failure_text('upload', media_button_label(pendingButton)));
      return RSVP.reject(err);
    }).then(function() {
      _this._activeImageSavePromise = null;
      finish_pending_image(pendingButton, pendingToken, 'landed');
    }, function() {
      _this._activeImageSavePromise = null;
      finish_pending_image(pendingButton, pendingToken, 'failed');
    });
    return this._activeImageSavePromise;
  },
  save_pending: function() {
    var _this = this;
    if(!this.controller || this.controller.isDestroyed || this.controller.isDestroying) { return RSVP.resolve(); }
    if(this._activeImageSavePromise) {
      return this._activeImageSavePromise;
    }
    if(this.controller.get('image_preview')) {
      return this.select_image_preview() || RSVP.resolve();
    } else if(this.controller.get('model.image') && !this.controller.get('model.image.incomplete')) {
      var license = this.controller.get('model.image.license');
      var original = this.controller.get('original_image_license') || {};
      emberSet(license, 'type', license.type || original.type);
      if(license.type != original.type || license.author_name != original.author_name || license.author_url != original.author_url) {
        if(this.controller && !this.controller.isDestroyed && !this.controller.isDestroying) {
          this.controller.set('model.pending_image', false);
        }
        if(this.controller.get('model.image.permissions.edit')) {
          var licenseButton = this.controller.get('model'); this.controller.get('model.image').save().then(function() {
            if(_this.controller && !_this.controller.isDestroyed && !_this.controller.isDestroying) {
              _this.controller.set('model.pending_image', false);
            }
          }, function() {
            media_failure_notice(picture_failure_text('license', media_button_label(licenseButton)));
            if(_this.controller && !_this.controller.isDestroyed && !_this.controller.isDestroying) {
              _this.controller.set('model.pending_image', false);
            }
          });
        } else {
          console.error("tried to save uneditable image");
          if(_this.controller && !_this.controller.isDestroyed && !_this.controller.isDestroying) {
            _this.controller.set('model.pending_image', false);
          }
        }
      }
    }
    return RSVP.resolve();
  },
  webcam_available: function() {
    return !!(navigator.getUserMedia || window.cg.capture_types().image);
  },
  user_media_ready: function(stream, stream_id) {
    var video = document.querySelector('#webcam_video');
    var _this = this;
    if(video) {
      // Modern API: attach the MediaStream directly. URL.createObjectURL(MediaStream)
      // was removed from browsers ("Overload resolution failed"), which left the
      // <video> with no source so the camera preview never appeared. `autoplay` on
      // the element starts playback once the stream is assigned.
      video.srcObject = stream;
    }
    if(stream_id) {
      stashesService.persist('last_stream_id', stream_id);
    }
    _this.clear_image_preview();
    _this.controller.set('image_search', null);
    var streams = _this.controller.get('webcam.video_streams');
    _this.controller.set('webcam', {
      stream: stream,
      showing: true,
      stream_id: stream_id,
      video_streams: streams
    });
    // The camera preview renders near the BOTTOM of the modal, below the fold, so
    // without this the user can't tell the camera turned on. Scroll it into view once
    // the "shown" layout has settled (deferred two frames).
    if(video && video.scrollIntoView && typeof window !== 'undefined' && window.requestAnimationFrame) {
      window.requestAnimationFrame(function() {
        window.requestAnimationFrame(function() {
          video.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });
      });
    }
    var enumerator = window.enumerateMediaDevices || (window.navigator && window.navigator.mediaDevices && window.navigator.mediaDevices.enumerateDevices);
    if(!enumerator && window.MediaStreamTrack && window.MediaStreamTrack.getSources) {
      enumerator = function() {
        return new RSVP.Promise(function(resolve, reject) {
          window.MediaStreamTrack.getSources(function(sources) {
            resolve(sources);
          });
        });
      };
    }
    if(enumerator && !streams) {
      enumerator().then(function(list) {
        var video_streams = [];
        list.forEach(function(device) {
          if(device.kind == 'videoinput' || device.kind == 'video') {
            video_streams.push({
              id: device.deviceId || device.id,
              label: device.label || ('camera ' + (video_streams.length + 1))
            });
          }
        });
        // If there's nothing to swap out, don't bother telling anyone
        if(video_streams.length <= 1) {
          video_streams = [];
        }
        if(_this.controller.get('webcam')) {
          _this.controller.set('webcam.video_streams', video_streams);
        }
      }, function() { });
    }
  },
  start_webcam: function() {
    var _this = this;
    capabilities.permissions.assert('record_video').then(function(res) {
      if(navigator.device && window.cg.capture_types().image) {
        navigator.device.capture.captureImage(function(files) {
          var media_file = files[0];
          var file = new window.File(media_file.name, media_file.localURL, media_file.type, media_file.lastModifiedDate, media_file.size);
          _this.file_selected(file);
        }, function(e) { 
          console.error('native image capture failed', e);
          _this.controller.set('webcam', {error: true});
        }, {limit: 1});
      } else if(navigator.getUserMedia) {
        var last_stream_id = stashesService.get('last_stream_id');
        var constraints = {video: true};
        if(last_stream_id) {
          constraints.video = {
            optional: [{
              sourceId: last_stream_id,
              deviceId: last_stream_id
            }]
          };
        }
        var promise = null;
        if(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
          promise = navigator.mediaDevices.getUserMedia(constraints);
        } else {
          promise = new RSVP.Promise(function(res, rej) {
            navigator.getUserMedia(constraints, function(stream) {
              res(stream);
            }, function(err) {
              rej(err);
            });
          });
        }
        promise.then(function(stream) {
          _this.user_media_ready(stream, last_stream_id);
        }, function(err) {
          _this.controller.set('webcam', {error: true});
          console.log("permission not granted", err);
        });
      }
    }, function(err) {
      _this.controller.set('webcam', {error: true});
    });
  },
  swap_streams: function() {
    var video = document.querySelector('#webcam_video');
    var current_stream_id = this.controller.get('webcam.stream_id');
    var streams = this.controller.get('webcam.video_streams');
    var index = 0;
    if(streams) {
      for(var idx = 0; idx < streams.length; idx++) {
        if(current_stream_id && streams[idx].id == current_stream_id) {
          index = idx;
        }
      }
    }
    var _this = this;
    if(streams && streams.length > 1) {
      index++;
      if(index > streams.length - 1) {
        index = 0;
      }
      var stream_id = streams[index] && streams[index].id;
      if(stream_id) {
        var stream = _this.controller.get('webcam.stream');
        if(stream && stream.stop) {
          stream.stop();
        } else if(stream && stream.getTracks) {
          stream.getTracks().forEach(function(track) {
            if(track.stop) {
              track.stop();
            }
          });
        }
        if(video) { video.src = null; }
        var promise = null;
        var constraints = {
          video: {
            optional: [{
              sourceId: stream_id,
              deviceId: stream_id
            }]
          }
        };
        if(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
          promise = navigator.mediaDevices.getUserMedia(constraints);
        } else {
          promise = new RSVP.Promise(function(res, rej) {
            navigator.getUserMedia(constraints, function(stream) {
              res(stream);
            }, function(err) {
              rej(err);
            });
          });
        }
        promise.then(function(stream) {
          _this.user_media_ready(stream, stream_id);
        }, function(err) {
          modal.error(i18n.t('error_swapping_streams', "There was an unexpected error while swapping streams"));
          console.log("permission not granted", err);
        });
      }
    }
  },
  toggle_webcam: function() {
    // TODO: cross-browser - https://developer.mozilla.org/en-US/docs/WebRTC/taking_webcam_photos
    var video = document.querySelector('#webcam_video');
    var canvas = document.querySelector('#webcam_canvas');
    var ctx = canvas && canvas.getContext('2d');
    if(!ctx || this.controller.get('webcam.snapshot')) {
      this.controller.set('image_preview', null);
      this.controller.set('webcam.snapshot', false);
    } else if(this.controller.get('webcam.stream')) {
      // Center-crop the largest square region of the live video and draw it to fill
      // the whole square (800x800) canvas — "cover" framing. The old draw placed the
      // video at a 100px vertical offset and squished it to 800x600 inside the square
      // canvas, which left empty top/bottom bands (and distorted the aspect). Covering
      // the full canvas paints every pixel with video, so there are no bands (no white
      // backfill needed) and the square image fills the square button.
      // `video` can be null when no #webcam_video element is mounted (e.g. unit tests
      // that exercise the snapshot path without rendering the modal). Guard the reads
      // so the intrinsic-size lookup falls back to the 800x600 defaults instead of
      // throwing on `null.videoWidth`. drawImage below already matched staging's
      // behavior for a null video (a no-op on the mocked ctx).
      var vw = (video && video.videoWidth) || 800;
      var vh = (video && video.videoHeight) || 600;
      var side = Math.min(vw, vh);
      var sx = (vw - side) / 2;
      var sy = (vh - side) / 2;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(video, sx, sy, side, side, 0, 0, canvas.width, canvas.height);
      // Webcam frames are opaque photos — export JPEG (~10x smaller than PNG) so the
      // capture is a ~70KB data URL instead of ~700KB. That keeps the S3 upload fast
      // and the board-save payload small (a stack of un-optimized PNG captures could
      // push the save past the 4MB request limit). content_type is inferred from the
      // data: URL downstream, so this stays consistent through save + upload.
      var data = canvas.toDataURL('image/jpeg', 0.82);
      this.controller.set('image_preview', {
        url: data
      });
      this.controller.set('webcam.snapshot', true);
      this.controller.set('image_preview.editor', null);
    }
  },
  load_badge: function(badge) {
    editManager.stashedBadge = badge;
  },
  retrieve_badge: function() {
    return editManager.retrieve_badge();
  },
  done_with_badge: function() {
    editManager.stashedBadge = null;
  }
}).create();

var videoGrabber = EmberObject.extend({
  setup: function(controller) {
    var _this = this;
    if (!controller || controller.isDestroyed || controller.isDestroying) {
      return;
    }
    this.controller = controller;
    _this.controller.addObserver('video_preview', _this, _this.default_video_preview_license);
  },
  triggerControllerAction: function(actionName) {
    var args = Array.prototype.slice.call(arguments, 1);
    var controller = this.controller;
    if(!controller) { return; }

    var action = controller.get && controller.get(actionName);
    if(action && typeof action === 'function') {
      return action.apply(null, args);
    }

    var targetActionName = typeof action === 'string' ? action : actionName;
    var target = controller.get && controller.get('targetObject');
    if(targetActionName && target && typeof target.send === 'function') {
      return target.send.apply(target, [targetActionName].concat(args));
    } else if(targetActionName && controller.send && typeof controller.send === 'function') {
      return controller.send.apply(controller, [targetActionName].concat(args));
    }
  },
  clear: function() {
    var stream = this.controller && this.controller.get('video_recording.stream');
    if(stream && stream.stop) {
      stream.stop();
    } else if(stream && stream.getTracks) {
      stream.getTracks().forEach(function(track) {
        if(track && track.stop) {
          track.stop();
        }
      });
    }
    this.toggle_recording_video('stop');
  },
  clear_video_work: function() {
    var videoUpload = document.getElementById('video_upload');
    if(videoUpload) { videoUpload.value = ''; }
    if(this.controller) {
      this.controller.set('video_preview', null);
    }
    this.clear();
    if(this.controller) {
      this.controller.set('video_recording', null);
    }
  },
  default_video_preview_license: function() {
    var user = appStateService.get('currentUser');
    if(user && this.controller && this.controller.get('video_preview')) {
      if(!this.controller.get('video_preview.license')) {
       this.controller.set('video_preview.license', {type: 'private'});
      }
      if(!this.controller.get('video_preview.license.author_name') && this.controller.get('video_preview.license')) {
        this.controller.set('video_preview.license.author_name', user.get('user_name'));
      }
      if(!this.controller.get('sound_preview.license.author_url') && this.controller.get('video_preview.license')) {
        this.controller.set('video_preview.license.author_url', user.get('profile_url'));
      }
    }
  },
  file_selected: function(file) {
    var _this = this;
    var reader = window.cg.read_file(file);
    reader.then(function(data) {
      window.cg.read_file(file, 'blob').then(null, function() { return RSVP.resolve(null); }).then(function(blob) {
        var res = {
          local_url: file.localURL,
          url: data.target.result,
          blob: blob,
          name: file.name
        };
        if(window.resolveLocalFileSystemURL && file.localURL) {
          window.resolveLocalFileSystemURL(file.localURL, function(e) {
            if(e && e.toURL) {
              res.local_url = e.toURL();
            }
            _this.controller.set('video_preview', res);
          });
        } else {
          _this.controller.set('video_preview', res);
        }
      });
    });
  },
  recorder_available: function() {
    return !!(capabilities.subsystem != 'Kindle' && (navigator.getUserMedia || window.cg.capture_types().video));
  },
  record_video: function() {
    var _this = this;
    this.controller.set('video_recording', {
      stream: this.controller.get('video_recording.stream'),
      ready: true
    });
    this.controller.set('video_preview', null);
    _this.controller.set('video_error', null);

    capabilities.permissions.assert('record_video').then(function(res) {
      if(window.cg.capture_types().video) {
        navigator.device.capture.captureVideo(function(files) {
          var media_file = files[0];
          var file = new window.File(media_file.name, media_file.localURL, media_file.type, media_file.lastModifiedDate, media_file.size);
          _this.file_selected(file);
        }, function(e) { 
          _this.controller.set('video_error', true);
          console.error('native vidoe capture failed', e) 
        }, {limit: 1});
      } else if(navigator.getUserMedia) {
        if(_this.controller.get('video_recording.stream')) {
          _this.user_media_ready(_this.controller.get('video_recording.stream'));
          return;
        }

        var last_stream_id = stashesService.get('last_stream_id');
        var constraints = {video: true, audio: true};
        if(last_stream_id) {
          constraints.video = {
            optional: [{
              sourceId: last_stream_id,
              deviceId: last_stream_id
            }]
          };
        }
        var promise = null;
        if(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
          promise = navigator.mediaDevices.getUserMedia(constraints);
        } else {
          promise = new RSVP.Promise(function(res, rej) {
            navigator.getUserMedia(constraints, function(stream) {
              res(stream);
            }, function(err) {
              rej(err);
            });
          });
        }
        promise.then(function(stream) {
          _this.user_media_ready(stream, last_stream_id);
        }, function(err) {
          _this.controller.set('video_error', true);
          console.log("permission not granted", err);
        });
      }
    }, function(err) {
      _this.controller.set('video_error', true);
    });
  },
  swap_streams: function() {
    var current_stream_id = this.controller.get('video_recording.stream_id');
    var streams = this.controller.get('video_recording.video_streams');
    var index = 0;
    if(streams) {
      for(var idx = 0; idx < streams.length; idx++) {
        if(current_stream_id && streams[idx].id == current_stream_id) {
          index = idx;
        }
      }
    }
    var _this = this;
    if(streams && streams.length > 1) {
      index++;
      if(index > streams.length - 1) {
        index = 0;
      }
      var stream_id = streams[index] && streams[index].id;
      if(stream_id) {
        var stream = _this.controller.get('video_recording.stream');
        if(stream && stream.stop) {
          stream.stop();
        } else if(stream && stream.getTracks) {
          stream.getTracks().forEach(function(track) {
            if(track.stop) {
              track.stop();
            }
          });
        }
        if(this.controller.get('video_recording')) {
          this.controller.set('video_recording.video_url', null);
        }
        var promise = null;
        var constraints = {
          video: {
            optional: [{
              sourceId: stream_id,
              deviceId: stream_id
            }]
          }
        };
        if(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
          promise = navigator.mediaDevices.getUserMedia(constraints);
        } else {
          promise = new RSVP.Promise(function(res, rej) {
            navigator.getUserMedia(constraints, function(stream) {
              res(stream);
            }, function(err) {
              rej(err);
            });
          });
        }
        promise.then(function(stream) {
          _this.user_media_ready(stream, stream_id);
        }, function(err) {
          modal.error(i18n.t('error_swapping_streams', "There was an unexpected error while swapping streams"));
          console.log("permission not granted", err);
        });
      }
    }
  },
  setup_media_recorder: function(stream, options) {
    var mediaRecorder = null;
    var _this = this;
    try {
      mediaRecorder = new window.MediaRecorder(stream, options);
    } catch (e0) {
      console.log('Unable to create MediaRecorder with options Object: ', e0);
      try {
        options = {mimeType: 'video/webm,codecs=vp9', bitsPerSecond: 100000};
        mediaRecorder = new window.MediaRecorder(stream, options);
      } catch (e1) {
        console.log('Unable to create MediaRecorder with options Object: ', e1);
        try {
          options = 'video/vp8'; // Chrome 47
          mediaRecorder = new window.MediaRecorder(stream, options);
        } catch (e2) {
          _this.controller.set('video_recording.error', true);
          console.error('Exception while creating MediaRecorder:', e2);
          return null;
        }
      }
    }
    return mediaRecorder;
  },
  user_media_ready: function(stream, stream_id) {
    var options = {mimeType: 'video/webm', bitsPerSecond: 100000};
    var _this = this;
    videoGrabber.recorded_blobs = [];
    var mediaRecorder = _this.setup_media_recorder(stream, options);
    if(!mediaRecorder) { return; }
    _this.controller.set('video_recording.error', false);

    mediaRecorder.addEventListener('dataavailable', function(event) {
      videoGrabber.recorded_blobs.push(event.data);
    });
    mediaRecorder.stopped = function() {
      var started = _this.controller.get('video_recording.started');
      var now = (new Date()).getTime();
      var blob = new Blob(videoGrabber.recorded_blobs, {type: 'video/webm'});
      videoGrabber.recorded_blobs = [];
      var reader = window.cg.read_file(blob);
      reader.then(function(data) {
        _this.controller.set('video_preview', {
          from_recording: true,
          url: data.target.result,
          duration: (now - started) / 1000,
          name: i18n.t('recorded_video', "Recorded video")
        });
        if(_this.controller.get('video_recording')) {
          _this.controller.set('video_recording.ready', false);
        }
      });
    };
    mediaRecorder.addEventListener('stop', function() {
      mediaRecorder.stopped();
    });
    mediaRecorder.addEventListener('recordingdone', function() {
      mediaRecorder.stopped();
    });

    if(mediaRecorder.stream != stream) {
      _this.clear_video_work();
    }
    var video_url = window.URL.createObjectURL(stream);
    if(stream_id) {
      stashesService.persist('last_stream_id', stream_id);
    }
    var streams = _this.controller.get('video_recording.video_streams');
    _this.controller.set('video_recording', {
      media_recorder: mediaRecorder,
      video_url: video_url,
      stream: stream,
      stream_id: stream_id,
      video_streams: streams
    });
    var enumerator = window.enumerateMediaDevices || (window.navigator && window.navigator.mediaDevices && window.navigator.mediaDevices.enumerateDevices);
    if(!enumerator && window.MediaStreamTrack && window.MediaStreamTrack.getSources) {
      enumerator = function() {
        return new RSVP.Promise(function(resolve, reject) {
          window.MediaStreamTrack.getSources(function(sources) {
            resolve(sources);
          });
        });
      };
    }
    if(enumerator && !streams) {
      enumerator.call(window.navigator.mediaDevices || window).then(function(list) {
        var video_streams = [];
        list.forEach(function(device) {
          if(device.kind == 'videoinput' || device.kind == 'video') {
            video_streams.push({
              id: device.deviceId || device.id,
              label: device.label || ('camera ' + (video_streams.length + 1))
            });
          }
        });
        // If there's nothing to swap out, don't bother telling anyone
        if(video_streams.length <= 1) {
          video_streams = [];
        }
        if(_this.controller.get('video_recording')) {
          _this.controller.set('video_recording.video_streams', video_streams);
        }
      });
    }
  },
  toggle_recording_video: function(action) {
    if(!action) {
      action = this.controller && this.controller.get('video_recording.recording') ? 'stop' : 'start';
    }
    var mr = this.controller && this.controller.get('video_recording.media_recorder');
    if(action == 'start' && mr && mr.state == 'inactive') {
      this.controller.set('video_recording.video_url', window.URL.createObjectURL(this.controller.get('video_recording.stream')));
      this.controller.set('video_recording.blob', null);
      this.controller.set('video_recording.recording', true);
      this.controller.set('video_recording.started', (new Date()).getTime());
      mr.start(100);
    } else if(action == 'stop' && mr && mr.state == 'recording') {
      this.controller.set('video_recording.recording', false);
      this.controller.set('video_recording.video_url', null);
      mr.stop();
    }
  },
  measure_duration: function(url, fallback_duration) {
    return new RSVP.Promise(function(resolve, reject) {
      var a = document.createElement('video');
      var done = false;
      a.preload = 'metadata';
      a.ondurationchange = function() {
        var duration = fallback_duration;
        if(a.duration && isFinite(a.duration)) {
          duration = a.duration;
        }
        done = true;
        resolve({
          duration: duration
        });
      };
      a.onerror = function() {
        done = true;
        reject({error: "video calculation failed"});
      };
      runLater(function() {
        if(!done) {
          var e = document.getElementById("video_elem");
          var duration = (e && e.duration) || 10;
          resolve({
            duration: duration
          });
        }
      }, 500);
      a.src = url;
    });
  },
  select_video_preview: function() {
    var preview = this.controller && this.controller.get('video_preview');
    if(!preview || !preview.url) { return; }
    this.controller.set('video_preview.saving', true);
    var _this = this;

    _this.triggerControllerAction('video_pending');

    if(preview.url.match(/^data:/)) {
      preview.content_type = preview.content_type || preview.url.split(/;/)[0].split(/:/)[1];
    }
    if(!preview.license || !preview.license.copyright_notice_url) {
      var preview_license = preview.license || {};
      var license_url = null;
      var licenses = LingoLinq.licenseOptions;
      for(var idx = 0; idx < licenses.length; idx++) {
        if(licenses[idx].id == preview_license.type) {
          license_url = licenses[idx].url;
        }
      }
      emberSet(preview_license, 'copyright_notice_url', license_url);
      emberSet(preview, 'license', preview_license);
    }

    var video_load = _this.measure_duration(preview.local_url || preview.url, preview.duration);

    var save_video = video_load.then(function(data) {
      var video = LingoLinq.store.createRecord('video', {
        content_type: preview.content_type || '',
        url: preview.url,
        blob: preview.blob,
        duration: data.duration,
        license: preview.license
      });

      return window.cg.save_record(video);
    });

    save_video.then(function(video) {
      _this.controller.set('video', video);
      _this.clear_video_work();
      _this.triggerControllerAction('video_ready', video.get('id'));
    }, function(err) {
      err = err || {};
      err.error = err.error || "unexpected error";
      lingoLinqExtras.track_error("upload failed: " + err.error);
      media_failure_notice(i18n.t('video_upload_failed', "The video did not upload, so nothing was changed."));
      _this.controller.set('video_preview.saving', false);
      _this.triggerControllerAction('video_not_ready');
    });
  },
  save_pending: function() {
    var _this = this;
    if(this.controller.get('video_preview')) {
      this.select_video_preview();
    } else if(this.controller.get('video')) {
      var license = this.controller.get('video.license');
      var original = this.controller.get('original_video_license') || {};
      if(license.type != original.type || license.author_name != original.author_name || license.author_url != original.author_url) {
        this.controller.set('pending_video', true);
        this.controller.get('video').save().then(function() {
          _this.controller.set('pending_video', false);
        }, function() {
          media_failure_notice(i18n.t('video_license_save_failed', "The video's license details did not save. The video itself is unchanged."));
          _this.controller.set('pending_video', false);
        });
      }
    }
  },
}).create();

var soundGrabber = EmberObject.extend({
  setup: function(button, controller) {
    this.controller = controller;
    var _this = this;
    this.button = button;
    if(button) {
      runLater(function() {
        button.findContentLocally().then(function() {
          var sound = button.get('sound');
          if(sound) {
            sound.check_for_editable_license();
          }
        });
      });
    }
    _this.controller.set('browse_audio', null);
    _this.controller.addObserver('sound_preview', _this, _this.default_sound_preview_license);
  },
  clear: function() {
    var stream = this.controller.get('sound_recording.stream');
    if(stream && stream.stop) {
      stream.stop();
    } else if(stream && stream.getTracks) {
      stream.getTracks().forEach(function(track) {
        if(track && track.stop) {
          track.stop();
        }
      });
    }
    this.toggle_recording_sound('stop');
  },
  clear_sound_work: function() {
    this.controller.set('sound_preview', null);
    this.clear();
    this.controller.set('sound_recording', null);
    this.controller.set('browse_audio', null);
    var soundUpload = document.getElementById('sound_upload');
    if(soundUpload) { soundUpload.value = ''; }
  },
  default_sound_preview_license: function() {
    var user = appStateService.get('currentUser');
    if(user && this.controller.get('sound_preview')) {
      if(!this.controller.get('sound_preview.license')) {
       this.controller.set('sound_preview.license', {type: 'private'});
      }
      if(!this.controller.get('sound_preview.license.author_name') && this.controller.get('sound_preview.license')) {
        this.controller.set('sound_preview.license.author_name', user.get('user_name'));
      }
      if(!this.controller.get('sound_preview.license.author_url') && this.controller.get('sound_preview.license')) {
        this.controller.set('sound_preview.license.author_url', user.get('profile_url'));
      }
    }
  },
  file_selected: function(file) {
    var _this = this;
    var reader = window.cg.read_file(file);
    this.controller.set('browse_audio', null);
    reader.then(function(data) {
      _this.controller.set('sound_preview', {
        url: data.target.result,
        name: file.name
      });
    });
  },
  recording_selected: function(file) {
    var error = modal.error;
    var _this = this;

    var type = null;
    if(window.cg.looks_like_audio(file)) {
      type = 'sound';
    } else if(file && file.name && file.name.match(/\.zip$/)) {
      type = 'zip';
    }

    if(type == 'sound') {
      // upload the sound and then reload the list if on the recordings page
      var reader = window.cg.read_file(file);
      var owner = this.recordings_page_owner(); // now, not once the file is read: the page can change
      if(_this.recordings_controller) {
        _this.recordings_controller.set('upload_status', {uploading: true});
      }
      reader.then(function(data) {
        _this.select_sound_preview({
          url: data.target.result,
          name: file.name
        }, owner).then(function(sound) {
          if(_this.recordings_controller) {
            _this.recordings_controller.set('upload_status', null);
            _this.recordings_controller.load_recordings();
          }
        }, function(err) {
          if(_this.recordings_controller) {
            _this.recordings_controller.set('upload_status', {error: true});
          }
          error(i18n.t('sound_upload_failed', "Upload failed"));
        });
      });
    } else if(type == 'zip') {
      if(!this.can_import_recordings()) { return; }
      var progressor = EmberObject.create({trackingImport: true}); // waits out a lost connection (upload_for_processing)
      modal.open('importing-recordings', progressor);
      var progress = window.cg.upload_for_processing(file, '/api/v1/sounds/imports', this.recordings_import_params(), progressor);

      progress.then(function(sounds) {
        if(_this.recordings_controller) {
          _this.recordings_controller.load_recordings();
        }
        if(modal.is_open('importing-recordings')) { modal.close(); } // it may be closed, and another dialog open
        modal.success(i18n.t('sounds_imported', "Your recordings have been imported or updated!"));
      }, function() { _this.recordings_import_failed(progressor); });
    } else {
      modal.error(i18n.t('unrecognized_sound_type', "The file you uploaded doesn't appear to be a valid audio or zip file"));
      return;
    }
  },
  recorder_available: function() {
    return !!(capabilities.subsystem != 'Kindle' && (navigator.getUserMedia || window.cg.capture_types().audio));
  },
  record_sound: function(auto_loading) {
    var _this = this;
    this.controller.set('sound_recording', {
      stream: this.controller.get('sound_recording.stream'),
      ready: true
    });
    this.controller.set('sound_preview', null);
    this.controller.set('browse_audio', null);

    function stream_ready(stream) {
      _this.controller.set('sound_recording.stream', stream);
      // TODO: not all browsers support webm..
      var mr = new window.MediaRecorder(stream, {mimeType: 'audio/webm'});
      _this.controller.set('sound_recording.media_recorder', mr);
      mr.addEventListener('dataavailable', function(event) {
        if(!_this.controller.get('sound_recording.blob') && _this.controller.get('sound_recording')) {
          _this.controller.set('sound_recording.blob', event.data);
        }
        _this.toggle_recording_sound('stop');
      });
      mr.stopped = function() {
        var temp_blob = _this.controller.get('sound_recording.blob');
        var blob = new Blob([temp_blob], {type: 'audio/webm'});
        var reader = window.cg.read_file(blob);
        reader.then(function(data) {
          _this.controller.set('sound_preview', {
            from_recording: true,
            url: data.target.result,
            name: i18n.t('recorded_sound', "Recorded sound")
          });
          if(_this.controller.get('sound_recording')) {
            _this.controller.set('sound_recording.ready', false);
          }
        });
      };

      mr.addEventListener('recordingdone', function() {
        mr.stopped();
      });
      mr.addEventListener('stop', function() {
        mr.stopped();
      });

      return mr;
    }
    capabilities.permissions.assert('record_audio').then(function(res) {
      if(navigator.getUserMedia || navigator.mediaDevices) {
        if(_this.controller.get('sound_recording.stream')) {
          stream_ready(_this.controller.get('sound_recording.stream'));
          return;
        }
        var promise = null;
        if(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
          promise = navigator.mediaDevices.getUserMedia({audio: true});
        } else {
          promise = new RSVP.Promise(function(res, rej) {
            navigator.getUserMedia({audio: true}, function(stream) {
              res(stream);
            }, function(err) {
              rej(err);
            });
          });
        }
        promise.then(function(stream) {
          var mr = stream_ready(stream);
  
          if(stream && stream.id && document.getElementById('sound_levels')) {
            var context = new window.AudioContext();
            var source = context.createMediaStreamSource(stream);
            var analyser = context.createAnalyser();
            var soundLevels = document.getElementById('sound_levels');
            var ctx = soundLevels ? soundLevels.getContext('2d') : null;
            if(!ctx) { return; }
            analyser.smoothingTimeConstant = 0.3;
            analyser.fftSize = 1024;
            var js = context.createScriptProcessor(2048, 1, 1);
            js.onaudioprocess = function() {
              // get the average, bincount is fftsize / 2
              var array =  new Uint8Array(analyser.frequencyBinCount);
              analyser.getByteFrequencyData(array);
              var values = 0;
              var average;
  
              var length = array.length;
  
              // get all the frequency amplitudes
              for (var i = 0; i < length; i++) {
                  values += array[i];
              }
  
              var average = values / length;
              var pct = average / 130;
  
              var gradient = ctx.createLinearGradient(0,50,0,250);
              gradient.addColorStop(1,'#00ff00');
              gradient.addColorStop(0.25,'#ffff00');
              gradient.addColorStop(0,'#ff0000');
              // clear the current state
              ctx.clearRect(0, 0, 400, 300);
  
              // set the fill style
              ctx.fillStyle=gradient;
  
              // create the meters
              ctx.fillRect(100,275,200,-250*pct);
            };
    //        source.connect(analyser);
    //        analyser.connect(js);
    //        js.connect(context.destination);
          }
        }, function(err) {
          _this.controller.set('sound_recording', {error: true});
          console.log("permission not granted", err);
        });
      } else if(!auto_loading && window.cg.capture_types().audio) {
        _this.native_record_sound();
      }
    }, function(err) {
      _this.controller.set('sound_recording', {error: true});
    });
  },
  native_record_sound: function() {
    var _this = this;
    if(window.cg.capture_types().audio) {
      navigator.device.capture.captureAudio(function(files) {
        var media_file = files[0];
        var file = new window.File(media_file.name, media_file.localURL, media_file.type, media_file.lastModifiedDate, media_file.size);
        _this.file_selected(file);
      }, function(e) { 
        console.error('native sound record failed', e)
      }, {limit: 1});
    }
  },
  toggle_recording_sound: function(action) {
    var mr = this.controller.get('sound_recording.media_recorder');
    if(action != 'stop' && !mr && !navigator.getUserMedia && window.cg.capture_types().audio) {
      this.native_record_sound();
      return;
    }
    if(!action) {
      action = this.controller.get('sound_recording.recording') ? 'stop' : 'start';
    }
    if(action == 'start' && mr && mr.state == 'inactive') {
      var _this = this;
      var delay = isTesting() ? 0 : 500;
      var start = function() {
        _this.controller.set('sound_recording.blob', null);
        _this.controller.set('sound_recording.recording', true);
        mr.start(60000);
      };
      if(isTesting()) {
        start();
      } else {
        runLater(start, 500);
      }
    } else if(action == 'stop' && mr && mr.state == 'recording') {
      this.controller.set('sound_recording.recording', false);
      mr.stop();
    }
  },
  // `owner` ({user_id}) is passed when the sound belongs to a page's person instead of to whatever the grabber
  // is attached to (recordings_page_owner).
  select_sound_preview: function(preview, owner) {
    preview = preview || (this.controller && this.controller.get('sound_preview'));
    if(!preview || !preview.url) { return; }
    if(owner) { return this.save_sound_for_page(preview, owner); }
    var _this = this;

    // A board button's sound (button settings set this.button): the settings can close, or move to
    // the next button, and the batch recorder can take the grabber over (audio-recorder.js setup),
    // all before this save settles. So the button and controller are captured here, the controller
    // is written only while it is still the one this started from, and the sound is applied to the
    // button it was recorded for. Board Save waits for it and a cancelled one applies nothing
    // (utils/pending_media.js). A sound with no board button (the batch recorder) keeps the old
    // direct flag.
    var startController = this.controller;
    var startButton = this.button;
    var boardButton = (startButton && startController && !startController.isDestroyed && !startController.isDestroying) ?
      (startController.get('model') || startButton) : null;
    var ownsController = function() {
      return !!startController && _this.controller === startController && !startController.isDestroyed && !startController.isDestroying;
    };
    var soundToken = null;
    if(boardButton) {
      soundToken = begin_pending_media(boardButton, 'pending_sound', 'user');
    } else if(startController) {
      startController.set('model.pending_sound', true);
    }
    var button_id = boardButton && emberGet(boardButton, 'id');
    // Nested sound[user_id] is not rewritten by Rails replace_helper_params.
    // Never send the literal 'self' (or a blank) — find_by_path treats it as a
    // user_name and 404s. Prefer a real global id; omit to default to @api_user.
    var user_id = this.controller && this.controller.get('user_id');
    if(user_id === 'self' || !user_id) {
      var current = appStateService && appStateService.get('currentUser');
      user_id = (current && (current.get('_actual_id') || current.get('id'))) || null;
      if(user_id === 'self') { user_id = null; }
    }
    // The language the button will speak, in the same order utils/button.js:731
    // uses, so transcription listens for it (ButtonSound#process_params stores
    // it; lib/speech_language.rb maps it).
    var board = this.controller && this.controller.get('board');
    var locale = board && ((appStateService && appStateService.get('vocalization_locale')) || emberGet(board, 'translations.current_vocalization') || emberGet(board, 'locale'));
    var save_sound = this.save_sound_record(preview, {user_id: user_id, locale: locale});

    return save_sound.then(function(sound) {
      if(boardButton) {
        if(!is_cancelled(soundToken)) {
          if(sound.check_transcription) { sound.check_transcription(); }
          if(ownsController()) {
            startController.set('model.sound', sound);
            startController.set('model.sound_id', sound.id);
            _this.clear_sound_work();
          } else {
            emberSet(boardButton, 'sound', sound);
            emberSet(boardButton, 'sound_id', sound.id);
          }
          editManager.change_button(button_id, {
            'sound': sound,
            'sound_id': sound.id, '_media_landing': soundToken
          });
        }
        finish_pending_media(soundToken, 'landed');
      } else if(ownsController()) {
        startController.set('model.sound', sound);
        startController.set('model.sound_id', sound.id);
        sound.check_transcription();
        _this.clear_sound_work();
        startController.set('model.pending_sound', false);
      }
      return {
        url: sound.get('url'),
        id: sound.id
      };
    }, function(err) {
      err = err || {};
      err.error = err.error || "unexpected error";
      lingoLinqExtras.track_error("upload failed: " + err.error);
      media_failure_notice(boardButton ? sound_failure_text('upload', media_button_label(boardButton)) : i18n.t('sound_upload_failed_no_button', "The new sound did not upload, so nothing was changed."));
      if(boardButton) {
        finish_pending_media(soundToken, 'failed');
      } else if(ownsController()) {
        startController.set('model.pending_sound', false);
      }
    });
  },
  /* Creates the sound and uploads it. What it belongs to is passed in: nothing here may read the grabber's
     controller or button, which stay set after their dialog closes and can be someone else's. */
  save_sound_record: function(preview, details) {
    if(preview.url.match(/^data:/)) {
      preview.content_type = preview.content_type || preview.url.split(/;/)[0].split(/:/)[1];
    }
    if(!preview.license || !preview.license.copyright_notice_url) {
      var preview_license = preview.license || {};
      var license_url = null;
      var licenses = LingoLinq.licenseOptions;
      for(var idx = 0; idx < licenses.length; idx++) {
        if(licenses[idx].id == preview_license.type) {
          license_url = licenses[idx].url;
        }
      }
      emberSet(preview_license, 'copyright_notice_url', license_url);
      emberSet(preview, 'license', preview_license);
    }

    var sound_load = new RSVP.Promise(function(resolve, reject) {
      var a = new window.Audio();
      a.ondurationchange = function() {
        resolve({
          duration: a.duration
        });
      };
      a.onerror = function() {
        if(capabilities.installed_app) {
          resolve({duration: 1});
        } else {
          reject({error: "sound calculation failed"});
        }
      };
      a.src = preview.url;
    });

    return sound_load.then(function(data) {
      var attrs = {
        content_type: preview.content_type || '',
        url: preview.url,
        name: preview.name,
        duration: data.duration,
        transcription: preview.transcription,
        license: preview.license
      };
      if(details.user_id) {
        attrs.user_id = details.user_id;
      }
      if(details.locale) {
        attrs.locale = details.locale;
      }
      var sound = LingoLinq.store.createRecord('sound', attrs);

      return window.cg.save_record(sound);
    });
  },
  /* Whose recordings page is open, as {user_id}. Only for that page's own upload: recordings_controller is never
     cleared, so elsewhere this is still the last person whose page was opened. user_id is null when it is the
     signed-in person's own page and only 'self' is known: the server then uses the signed-in user. */
  recordings_page_owner: function() {
    var user = this.recordings_controller && this.recordings_controller.get('model');
    if(!user) { return null; }
    var user_id = backend_user_id(user);
    return {user_id: user_id === 'self' ? null : user_id};
  },
  save_sound_for_page: function(preview, owner) {
    var _this = this;
    return this.save_sound_record(preview, {user_id: owner.user_id}).then(function(sound) {
      return {
        url: sound.get('url'),
        id: sound.id
      };
    }, function(err) {
      _this.clear_recording_upload();
      lingoLinqExtras.track_error("upload failed: " + ((err && err.error) || "unexpected error"));
      media_failure_notice(i18n.t('sound_upload_failed_no_button', "The new sound did not upload, so nothing was changed."));
    });
  },
  // The server refuses this too (Api::SoundsController#import). Said before the import dialog opens, so it never
  // appears to start.
  can_import_recordings: function() {
    var permissions = this.recordings_controller && this.recordings_controller.get('model.permissions');
    if(!permissions || emberGet(permissions, 'edit')) { return true; }
    media_failure_notice(i18n.t('recordings_import_needs_edit', "You need permission to edit this person's account to import a zip file for them."));
    return false;
  },
  // No user_id at all, never a blank one, when it is not known: the server refuses a blank.
  recordings_import_params: function() {
    var owner = this.recordings_page_owner();
    return (owner && owner.user_id) ? {user_id: owner.user_id} : {};
  },
  // Only a changed choice reaches the page, so without this the same file, or a corrected one with the same name, could
  // not be chosen again. Only after a failure: while an import runs, the same zip must not be started twice.
  clear_recording_upload: function() {
    var upload = document.getElementById('recording_upload');
    if(upload) { upload.value = ''; }
  },
  recordings_import_failed: function(progressor) {
    this.clear_recording_upload();
    // The person may have closed the import dialog and opened another: only the import's own is closed.
    var dialog_open = modal.is_open('importing-recordings');
    // Still open, it already shows that the import ran and failed (importing-recordings.hbs).
    if(dialog_open && progressor.get('status.errored')) { return; }
    if(dialog_open) { modal.close(); }
    media_failure_notice(i18n.t('upload_failed', "Upload failed"));
  },
  save_pending: function() {
    var _this = this;
    if(this.controller.get('sound_preview')) {
      this.select_sound_preview();
    } else if(this.controller.get('model.sound')) {
      var license = this.controller.get('model.sound.license') || {};
      var original = this.controller.get('original_sound_license') || {};
      if(license.type != original.type || license.author_name != original.author_name || license.author_url != original.author_url) {
        this.controller.set('model.pending_sound', true);
        var licenseButton = this.controller.get('model'); this.controller.get('model.sound').save().then(function() {
          _this.controller.set('model.pending_sound', false);
        }, function() {
          media_failure_notice(sound_failure_text('license', media_button_label(licenseButton)));
          _this.controller.set('model.pending_sound', false);
        });
      }
    }
  },
  browse_audio: function() {
    var controller = this.controller;
    controller.set('browse_audio', true);
  },
  find_element: function(id) {
    return document.getElementById(id);
  },
  play_audio: function(sound) {
    var elem = soundGrabber.find_element(sound.get('id'));
    if(elem && elem.currentTime > 0 && !elem.paused) {
      sound.set('playing', false);
      elem.pause();
    } else if(elem) {
      sound.set('playing', true);
      elem.currentTime = 0;
      elem.addEventListener('ended', function() {
        sound.set('playing', false);
      });
      elem.addEventListener('paused', function() {
        sound.set('playing', false);
      });
      elem.play();
    }
  }
}).create();

var boardGrabber = EmberObject.extend({
  setup: function(button, controller) {
    this.controller = controller;
    this.button = button;
  },
  clear: function() {
    this.controller.set('foundBoards', null);
    this.controller.set('linkedBoardName', null);
    this.controller.set('pending_board', null);
    this.controller.set('confirm_found_board', null);
  },
  find_board: function() {
    var _this = this;
    var search_type = this.controller.get('board_search_type');
    this.controller.set('foundBoards', {term: this.controller.get('linkedBoardName'), ready: false});
    this.controller.set('confirm_found_board', null);
    var find_args =  {};
    var raw = this.controller.get('linkedBoardName');
    var key = boardKeyFromInput(raw);
    var q = key || raw;
    if(search_type == 'personal') {
      find_args = {user_id: 'self', include_shared: true};
    } else if(search_type == 'personal_public') {
      find_args = {user_id: 'self', public: true, include_shared: true};
    } else if(search_type == 'current_user') {
      find_args = {user_id: this.controller.get('board.user_name'), include_shared: true };
    } else if(search_type == 'current_user_starred') {
      find_args = {user_id: this.controller.get('board.user_name'), starred: true };
    } else if(search_type == 'personal_starred') {
      find_args = {user_id: 'self', starred: true};
    } else if(search_type == 'personal_public_starred') {
      find_args = {user_id: 'self', starred: true, public: true };
    } else {
      find_args = {public: true};
    }
    find_args.allow_job = true;
    find_args.preferred_locale = this.controller.get('board.locale');
    var keyed_find = RSVP.resolve([]);
    if(key.match(/^[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+|\d+_\d+$/) || key) {
      // right now this is always doing a double-lookup, first for an exact
      // match by key and then by query string. It'd be better if it were only
      // one lookup..
      var keyed_find_args = Object.assign({}, find_args, {key: key});
      keyed_find = LingoLinq.store.query('board', keyed_find_args).then(null, function() { return RSVP.resolve([]); });
    }
    keyed_find.then(function(data) {
      var board = data.find(function() { return true; });
      if(!board || !_this.controller.get('linkedBoardName')) {
        find_args.q = q;
        _this.controller.set('foundBoards.locale', find_args.preferred_locale);
        LingoLinq.store.query('board', find_args).then(function(data) {
          if(data.meta && data.meta.progress) {
            progress_tracker.track(data.meta.progress, function(event) {
              if(event.status == 'errored') {
                _this.set('personal_results', {results: []});
              } else if(event.status == 'finished') {
                var result = [];
                event.result.board.forEach(function(board) {
                  result.push(LingoLinq.store.push({ data: {
                    id: board.id,
                    type: 'board',
                    attributes: board
                  }}));
                });
                _this.controller.set('foundBoards.ready', true);
                _this.controller.set('foundBoards.results', result);
              }
            });
          } else {
            _this.controller.set('foundBoards.ready', true);
            _this.controller.set('foundBoards.results', Utils.query_results_as_array(data));
          }
        });
      } else {
        _this.pick_board(board);
      }
    }, function() { });
  },
  build_board: function() {
    var board = LingoLinq.store.createRecord('board', {
      name: this.controller.get('linkedBoardName'),
      copy_access: true,
      grid: {}
    });
    this.controller.set('confirm_found_board', null);
    var original_board = this.controller.get('board');
    if(original_board) {
      board.set('grid.rows', original_board.get('grid.rows') || 2);
      board.set('grid.columns', original_board.get('grid.columns') || 4);
      board.set('locale', original_board.get('locale'));
    } else {
      board.set('grid.rows', 2);
      board.set('grid.columns', 4);
    }
    board.set('for_user_id', 'self');
    if(appStateService.get('currentUser.known_supervisees')) {
      var sups = appStateService.get('currentUser.known_supervisees');
      if(sups.length > 0) {
        var user_name = original_board.get('user_name');
        sups.forEach(function(sup) {
          if(sup.user_name == user_name) {
            board.set('for_user_id', sup.id);
          }
        });
      }
    }
    this.controller.set('pending_board', board);
  },
  cancel_build_board: function() {
    this.controller.set('pending_board', null);
  },
  create_board: function(opts) {
    var board = this.controller.get('pending_board');
    if(board.get('copy_access')) {
      var original_board = this.controller.get('board');
      if(original_board) {
        board.set('license', original_board.get('license'));
        board.set('public', original_board.get('public'));
        board.set('visibility', original_board.get('visibility'));
      }
    }
    if(opts && opts.source_id) {
      board.set('source_id', opts.source_id);
    }
    var _this = this;
    board.save().then(function(board) {
      _this.pick_board(board);
    }, function() { });
  },
  copy_found_board: function() {
    var _this = this;
    var board = _this.controller.get('confirm_found_board');
    if(!board) { return; }

    var source_board_user_name = _this.controller.get('board.user_name');
    var editable_supervisee_author = (appStateService.get('currentUser.known_supervisees') || []).find(function(s) { return s.edit_permission && s.user_name == source_board_user_name; });
    var new_author = (editable_supervisee_author || {}).user_name || appStateService.get('currentUser.user_name');

    board.set('copy_status', {copying: true});
    board.set('sharing_status', null);
    board.reload().then(function() {
      board.set('copy_status', {copying: true});
      LingoLinq.store.findRecord('user', new_author).then(function(user) {
        editManager.copy_board(board, 'copy_only', user).then(function(copy) {
          board.set('copy_status', null);
          _this.pick_board(copy, true);
        }, function(err) {
          board.set('copy_status', {error: true});
        });
      }, function() {
        board.set('copy_status', {error: true});
      });
    }, function() {
      board.set('copy_status', {error: true});
    });
  },
  share_board: function(board) {
    var _this = this;
    var source_board_user_name = _this.controller.get('board.user_name');
    var include_downstream = true;
    var allow_editing = false;
    var sharing_key = "add_deep-" + source_board_user_name;
    board.set('sharing_key', sharing_key);
    board.set('copy_status', null);
    board.set('sharing_status', {sharing: true});
    board.save().then(function() {
      board.set('sharing_status', null);
      boardGrabber.pick_board(board, true);
    }, function(xhr) {
      board.set('sharing_status', {error: true});
    });
  },
  pick_board: function(board, force) {
    var _this = this;
    var source_board_user_name = _this.controller.get('board.user_name');
    var linked_board_user_name = board.get('user_name');
    var current_user_name = appStateService.get('currentUser.user_name');
    var editable_supervisee_author = (appStateService.get('currentUser.known_supervisees') || []).find(function(s) { return s.edit_permission && s.user_name == source_board_user_name; });
    var can_copy_for_author = editable_supervisee_author || current_user_name == source_board_user_name;

    var confirm = false;
    if(can_copy_for_author && source_board_user_name != linked_board_user_name) {
      // if the current user is allowed to make copies for the edited board's author, ask for
      // confirmation and copy for the edited board's author
      confirm = true;
    } else if(!can_copy_for_author && source_board_user_name != linked_board_user_name && current_user_name != linked_board_user_name) {
      // if the current user is not allowed to make copies for the edited board's author,
      // only ask if the board matches neither the current user not the board author,
      // and then make the copy for the current user
      confirm = true;
    }
    if(confirm && !force) {
      board.set('copy_status', null);
      board.set('sharing_status', null);
      board.set('copy_or_share', board.get('visibility') == 'private');
      this.controller.set('confirm_found_board', board);
    } else {
      this.controller.set('confirm_found_board', null);
      editManager.change_button(this.controller.get('model.id'), {
        load_board: {
          id: board.id,
          key: board.get('key')
        }
      });
      this.clear();
    }
  },
  files_dropped: function(files) {
    var board = null;
    for(var idx = 0; idx < files.length; idx++) {
      if(!board && files[idx].name.match(/\.(obf|obz)$/)) {
        board = files[idx];
      }
    }
    if(board) {
      boardGrabber.file_selected(board);
    } else {
      alert(i18n.t('no_valid_board_found', "No valid board file found"));
    }
  },
  file_selected: function(board) {
    if(!board) {
      modal.close();
      modal.error(i18n.t('invalid_board_file', "Please select a valid board file (.obf or .obz)"));
      return;
    }

    var startImport = function(recipientGlobalIds) {
      var progressor = EmberObject.create();
      var error = modal.error;

      const imports = window.cg.boardImportStatus;
      imports?.begin(progressor);
      modal.open('importing-boards', progressor);

      var type = 'obf';
      if(board.name && board.name.match(/\.obz$/)) {
        type = 'obz';
      }

      var successPost = null;
      if(recipientGlobalIds && recipientGlobalIds.length > 0) {
        successPost = {recipient_global_ids: recipientGlobalIds};
      }

      var progress = window.cg.upload_for_processing(board, '/api/v1/boards/imports', {type: type}, progressor, {
        blob: board,
        success_post_json: successPost
      });

      progress.then(function(boards) {
        if (imports?.finish(progressor, boards)) { return; }
        var dismissBg = progressor.get('import_dismissed_to_background');
        var navigateToImport = function(importKey) {
          var importParts = importKey ? importKey.split('/') : [];
          if(importParts.length === 2) {
            // Honor the view preference rather than hardcoding the modern shell.
            // `appStateService`, not `boardGrabber.get('appState.…')` — boardGrabber is a
            // bare EmberObject (:2770) with no service injection; the `appState` service
            // lives on the contentGrabbers Service (:22). Every other user lookup in this
            // object goes through the module-level ref for the same reason (:2866, :3085).
            var _cg_user = appStateService.get('currentUser');
            boardGrabber.transitioner.transitionTo(board_view_route(_cg_user), importParts[0], importParts[1]);
          } else {
            boardGrabber.transitioner.transitionTo('board', importKey);
          }
        };
        if(boards[0] && boards[0].key) {
          var importKey = boards[0].key;
          const partial = boardImportNotice(boards[0]);
          if(dismissBg) {
            modal.flash(
              partial || i18n.t('board_import_finished_background', "Your board import finished."),
              'success',
              false,
              true,
              {
                timeout: 12000,
                action: {
                  text: i18n.t('open_imported_board', "Open board"),
                  callback: function() {
                    navigateToImport(importKey);
                  }
                }
              }
            );
          } else if(modal.is_open('importing-boards')) {
            navigateToImport(importKey);
            if(partial) { modal.notice(partial); }
          } else {
            modal.notice(partial || i18n.t('boards_imported', "Board(s) successfully imported!"));
          }
        } else {
          if(modal.is_open('importing-boards')) {
            modal.close();
          }
          if(dismissBg) {
            if(boards.error && boards.error.protected) {
              modal.error(i18n.t('protected_import_failed', "Board Import Failed: Protected Materials cannot be imported"));
            } else {
              modal.error(i18n.t('board_import_failed', "Board Import failed"));
            }
          } else {
            if(boards.error && boards.error.protected) {
              modal.error(i18n.t('protected_import_failed', "Board Import Failed: Protected Materials cannot be imported"));
            } else {
              modal.error(i18n.t('board_import_failed', "Board Import failed"));
            }
          }
        }
      }, function() {
        if (imports?.finish(progressor, null)) { return; }
        var dismissBg = progressor.get('import_dismissed_to_background');
        if(modal.is_open('importing-boards')) {
          modal.close();
        }
        if(dismissBg) {
          modal.error(i18n.t('upload_failed', "Upload failed"));
        } else {
          error(lostContactMessage(progressor) || i18n.t('upload_failed', "Upload failed"));
        }
      });
    };

    if(appStateService.get('feature_flags.multi_user_board_import') && !isTesting()) {
      modal.open('import-board-recipients', {file: board}).then(function(res) {
        if(!res || res.dismissed) {
          return;
        }
        startImport(res.recipient_global_ids || []);
      });
    } else {
      startImport(null);
    }
  }
}).create();

var linkGrabber = EmberObject.extend({
  setup: function(button, controller) {
    this.controller = controller;
    this.button = button;
  },
  clear: function() {
  },
  find_apps: function() {
    var _this = this;
    var os = this.controller.get('app_find_mode') || 'ios';
    var q = this.controller.get(os + '_app_name');
    this.controller.set('foundApps', {term: q, ready: false});
    if(os == 'ios' || os == 'android') {
      var lookup = persistenceService.ajax('/api/v1/search/apps?q=' + encodeURIComponent(q) + '&os=' + os, {
        type: 'GET'
      });

      return lookup.then(function(results) {
        _this.controller.set('foundApps.ready', true);
        _this.controller.set('foundApps.results', results);
      }, function() {
        _this.controller.set('foundApps.ready', true);
        _this.controller.set('foundApps.results', []);
      });
    } else {
      return RSVP.resolve([]);
    }
  },
  pick_app: function(app) {
    var os = this.controller.get('app_find_mode') || 'ios';
    if(!this.controller.get('model.apps')) {
      this.controller.set('model.apps', {web: {}});
    }
    this.controller.set('model.apps.' + os, app);
    this.controller.set('foundApps', null);
  },
  set_custom: function() {
    var os = this.controller.get('app_find_mode') || 'ios';
    if(this.controller.get('model.apps.' + os)) {
      this.controller.set('model.apps.' + os + '.custom', true);
    }
  },
  set_app_find_mode: function(mode) {
    this.controller.set('app_find_mode', mode);
    if(!this.controller.get('model.apps')) {
      this.controller.set('model.apps', {web: {}});
    }
    this.controller.set('foundApps', null);
  }
}).create();

document.addEventListener('dragover', function(event) {
  if(document.getElementById('find_picture')) {
    event.preventDefault();
  }
});
document.addEventListener('change', function(event) {
  var uploadIds = ['image_upload', 'sound_upload', 'board_upload', 'avatar_upload', 'video_upload', 'badge_upload', 'recording_upload', 'log_upload'];
  if(uploadIds.indexOf(event.target.id) !== -1) {
    var type = 'image';
    if(event.target.id == 'sound_upload') { type = 'sound'; }
    if(event.target.id == 'video_upload') { type = 'video'; }
    if(event.target.id == 'board_upload') { type = 'board'; }
    if(event.target.id == 'avatar_upload') { type = 'avatar'; }
    if(event.target.id == 'badge_upload') { type = 'badge'; }
    if(event.target.id == 'recording_upload') { type = 'recording'; }
    if(event.target.id == 'log_upload') { type = 'log'; }
    var files = event.target.files;
    window.cg.file_selected(type, files);
  }
});

document.addEventListener('paste', function(event) {
  if(document.getElementById('find_picture')) {
    var data = event && event.clipboardData && event.clipboardData.items;
    var found_file = false;
    if(data) {
      for(var idx = 0; idx < data.length; idx++) {
        if(data[idx] && data[idx].kind == 'file') {
          found_file = true;
        }
      }
    }
    if(found_file) {
      window.cg.file_pasted('image', data);
      event.preventDefault();
      event.stopPropagation();
    }
  }
});

document.addEventListener('drop', function(event) {
  event.preventDefault();
  event.stopPropagation();
  var buttonElem = event.target.closest('.button');
  if(buttonElem) {
    var dropTargets = document.querySelectorAll('.button.drop_target');
    dropTargets.forEach(function(el) { el.classList.remove('drop_target'); });
    var id = buttonElem.getAttribute('data-id');
    window.cg.content_dropped(id, event.dataTransfer);
  } else if(document.getElementById('find_picture')) {
    if(pictureGrabber.controller.get('model.id')) {
      window.cg.content_dropped(pictureGrabber.controller.get('model.id'), event.dataTransfer);
    }
  } else if(event.target.closest('.board_drop')) {
    boardGrabber.files_dropped(event.dataTransfer.files);
  }
  event.stopPropagation();
});

document.addEventListener('keydown', function(event) {
  if(event.target.closest('.form-horizontal') && (event.code == 'Space' || event.keyCode == 32) && event.target.tagName == 'BUTTON') {
    if(event.target.closest("#button_settings")) {
      var recordingStatus = document.getElementById("recording_status");
      if(recordingStatus) {
        recordingStatus.focus();
        event.preventDefault();
        soundGrabber.toggle_recording_sound();
      }
    }
  }
});
capabilities.data_uri_to_blob = function(uri) {
  if (window.cg && window.cg.data_uri_to_blob) {
    return window.cg.data_uri_to_blob(uri);
  }
  return null;
};

// ask_server_to_fetch, after a 5xx: three tries at most, waits drawn from 0-1 s, then 0-2 s
var SERVER_FETCH_ATTEMPTS = 3;
var SERVER_FETCH_WAIT_BASE_MS = 1000;
var SERVER_FETCH_WAIT_CAP_MS = 4000;

contentGrabbers.reopen({
  // A picture picked by web address whose upload from this device failed. The server still holds
  // the address (settings['pending_url']), and a save of the record by its editor makes the server
  // fetch the picture itself (uploadable.rb check_for_pending, images_controller.rb update); its
  // answer carries the address as url. A repeat answers the same; one made before the server's
  // fetch runs schedules that fetch again, which stores the same file. After a 5xx it is tried
  // again with capped, fully jittered backoff. Not after no answer: the ajax layer already sends a
  // PUT with no answer once more (utils/extras.js, the status 0 branch), and retrying at two layers
  // multiplies requests. Never offline or after a 4xx. Resolves with the record either way;
  // picture_not_saved says whether the picture is still missing.
  ask_server_to_fetch: function(record, upload_err) {
    var _this = this;
    // The proxy that read the picture for the device runs on the server. It answers 400 for most
    // failures (not an image, too large, a remote error or a brief outage; only a timeout is 504,
    // search_controller.rb proxy), so the server's own fetch would usually fail too, after its answer
    // had already put the outside address in url. Not saved, without asking; Try again asks.
    var proxy_status = upload_err && upload_err.from_proxy && ((upload_err.fakeXHR && upload_err.fakeXHR.status) || upload_err.status);
    if(proxy_status >= 400 && proxy_status < 500) {
      record.set('picture_not_saved', true);
      return RSVP.resolve(record);
    }
    var attempt = function(n) {
      return persistenceService.ajax('/api/v1/images/' + record.get('id'), {type: 'PUT', data: {image: {}}}).then(null, function(err) {
        var status = err && ((err.fakeXHR && err.fakeXHR.status) || err.status);
        var may_succeed_later = !(err && err.offline) && status >= 500;
        if(may_succeed_later && n + 1 < SERVER_FETCH_ATTEMPTS) {
          return _this.server_fetch_wait(n).then(function() {
            // a torn-down app (tests) does not send another request
            if(_this.isDestroyed || _this.isDestroying) { return RSVP.reject(err); }
            return attempt(n + 1);
          });
        }
        return RSVP.reject(err);
      });
    };
    return attempt(0).then(function(res) {
      var image = (res && res.image) || {};
      if(image.url) {
        record.set('url', image.url);
        record.set('pending', !!image.pending);
      }
      record.set('picture_not_saved', !image.url);
      return record;
    }, function(err) {
      console.warn("server fetch of image failed", record.get('id'), err);
      record.set('picture_not_saved', true);
      return record;
    });
  },
  // Full jitter: a random wait up to an exponential ceiling, so retries from many devices spread out.
  server_fetch_wait: function(n) {
    var ceiling = Math.min(SERVER_FETCH_WAIT_CAP_MS, SERVER_FETCH_WAIT_BASE_MS * Math.pow(2, n));
    return new RSVP.Promise(function(resolve) {
      setTimeout(resolve, Math.floor(Math.random() * ceiling));
    });
  },
  boardGrabber: boardGrabber,
  soundGrabber: soundGrabber,
  linkGrabber: linkGrabber,
  pictureGrabber: pictureGrabber,
  videoGrabber: videoGrabber
});
window.cg = contentGrabbers;
/* THE DROP SPINNER (2026-10-02, requested: "after the user drops the image, add a spinner indicating
   it is working on replacing the image"). An overlay ELEMENT inside the button, not a class on it:
   board-detail's tile classes are template-bound (components/board-detail-grid.hbs), so a class added
   here would be wiped by the next re-render. Cleared by button id, wherever the tile now is. Styled
   by `.ll-drop-uploading` in app.scss. */
function drop_spinner_selector_id(button_id) {
  var id = String(button_id);
  return (window.CSS && window.CSS.escape) ? window.CSS.escape(id) : id.replace(/["\\]/g, '');
}
function drop_spinner_show(button_id) {
  if(typeof document === 'undefined') { return; }
  var btn = document.querySelector('.button[data-id="' + drop_spinner_selector_id(button_id) + '"]');
  if(!btn || btn.querySelector('.ll-drop-uploading')) { return; }
  var veil = document.createElement('span');
  veil.className = 'll-drop-uploading';
  veil.setAttribute('data-drop-for', String(button_id));
  veil.setAttribute('role', 'status');
  veil.setAttribute('aria-label', i18n.t('loading', "Loading..."));
  var spinner = document.createElement('span');
  spinner.className = 'md-loading-spinner';
  spinner.setAttribute('aria-hidden', 'true');
  veil.appendChild(spinner);
  btn.appendChild(veil);
}
function drop_spinner_clear(button_id) {
  if(typeof document === 'undefined') { return; }
  document.querySelectorAll('.ll-drop-uploading[data-drop-for="' + drop_spinner_selector_id(button_id) + '"]').forEach(function(el) { el.remove(); });
}


/* #1399 section 6. A failed upload or media-settings save used to open a native alert(), which blocks
 * the page until it is dismissed (it froze an automated test browser twice). It is now the app's error
 * toast (utils/modal.js flash -> app_state.show_toast; components/app-toast.hbs, role="status", with a
 * Dismiss button), kept up 8 seconds rather than 3.5, and it says what happened to the button. The
 * technical error is still sent to lingoLinqExtras.track_error by each caller. */
function media_failure_notice(text) {
  try {
    modal.error(text, false, false, { timeout: 8000 });
  } catch(e) {
    // modal.flash throws before the app has set up its routes; a failure report must never break the
    // failure path around it (each caller still finishes its pending upload afterwards).
    console.error(text);
  }
}

function media_button_label(button) {
  var label = button && emberGet(button, 'label');
  return label ? String(label) : null;
}

/* i18n.t HTML-escapes every interpolated value (utils/i18n.js escapeHtmlForInterpolation) and the toast
 * escapes its text again ({{this.app_state.toast.message}}), so a label like don't would show as
 * don&#39;t. The label is given to i18n.t as a placeholder and put in after, so it is escaped once. */
var LABEL_SLOT = 'LABELSLOT7f3a';
function with_label(text, label) {
  return String(text).split(LABEL_SLOT).join(label);
}

function picture_failure_text(what, label) {
  if(what === 'license') {
    return label ? with_label(i18n.t('picture_license_save_failed_for_button', "The license details for the picture on \"%{label}\" did not save. The picture itself is unchanged.", {label: LABEL_SLOT}), label) :
      i18n.t('picture_license_save_failed_no_label', "The license details for the picture did not save. The picture itself is unchanged.");
  }
  return label ? with_label(i18n.t('picture_upload_failed_for_button', "The new picture for \"%{label}\" did not upload, so the button was not changed.", {label: LABEL_SLOT}), label) :
    i18n.t('picture_upload_failed_no_label', "The new picture did not upload, so the button was not changed.");
}

function sound_failure_text(what, label) {
  if(what === 'license') {
    return label ? with_label(i18n.t('sound_license_save_failed_for_button', "The license details for the sound on \"%{label}\" did not save. The sound itself is unchanged.", {label: LABEL_SLOT}), label) :
      i18n.t('sound_license_save_failed_no_label', "The license details for the sound did not save. The sound itself is unchanged.");
  }
  return label ? with_label(i18n.t('sound_upload_failed_for_button', "The new sound for \"%{label}\" did not upload, so the button was not changed.", {label: LABEL_SLOT}), label) :
    i18n.t('sound_upload_failed_no_label', "The new sound did not upload, so the button was not changed.");
}

export default contentGrabbers;

// Last, so the baselined lint rows above keep their line numbers (.eslint-todo).
import backend_user_id from '../utils/backend_user_id';
