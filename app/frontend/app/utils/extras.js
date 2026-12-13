import EmberObject from '@ember/object';
import { set as emberSet, get as emberGet } from '@ember/object';
import { later as runLater } from '@ember/runloop';
import $ from 'jquery';
import RSVP from 'rsvp';
import LingoLinq from '../app';
import stashes from './_stashes';
import session from './session';
import i18n from './i18n';
import capabilities from './capabilities';
import app_state from './app_state';

(function() {
  var console_debug = function(str) {
    if(console.debug) {
      console.debug(str);
    } else {
      console.log(str);
    }
  };

  var ready = function(type) {
    ready.types = ready.types || {};
    ready.types[type] = true;
    if(ready.type_callbacks[type]) {
      ready.type_callbacks[type].forEach(function(cb) {
        cb();
      });
      ready.type_callbacks[type] = null;
    }
    if(ready.types.init && ready.types.extras && ready.types.device && ready.types.lang && !ready.done) {
      ready.done = true;
      ready('all');
      // session.restore() is now handled in instance-initializers/session.js to ensure service is ready
      runLater(function() {
        $('html,body').scrollTop(0);
        console.log("LINGOLINQ: ready to start");
        // Only advance readiness once to prevent "same root element" / "descendant of existing app" errors
        if(!window.LingoLinq || !window.LingoLinq.readinessAdvanced) {
          if(window.LingoLinq && window.LingoLinq.app) {
            window.LingoLinq.app.advanceReadiness();
            window.LingoLinq.readinessAdvanced = true;
          }
        }
        LingoLinq.ready();
      });
    }
  };
  ready.watch = function(type, callback) {
    ready.types = ready.types || {};
    ready.type_callbacks = ready.type_callbacks || {};
    if(ready.types[type]) {
      callback();
    } else {
      ready.type_callbacks[type] = ready.type_callbacks[type] || [];
      ready.type_callbacks[type].push(callback);
    }
  };

  var extras = EmberObject.extend({
    setup: function(application) {
      application.register('lingolinq:extras', extras, { instantiate: false, singleton: true });
    },
    advance: ready,
    enable: function() {
      if(this.get('ready')) { return; }

      console_debug("LINGOLINQ: extras ready");
      if(window.app_version) {
        console_debug("LINGOLINQ: app version " + window.app_version);
      }
      this.set('ready', true);
      if(window.speechSynthesis) {
        console_debug("LINGOLINQ: tts enabled");
      }
      extras.advance('extras');
    },
    storage: {
      find: function(store, key) {
        var defer = RSVP.defer();
        capabilities.invoke({type: 'lingoLinqExtras', method: 'storage_find', options: {store: store, key: key}}).then(function(res) {
          defer.resolve(res);
        }, function(err) {
          defer.reject(err);
        });
        return defer.promise;
      },
      find_all: function(store, ids) {
        var defer = RSVP.defer();
        capabilities.invoke({type: 'lingoLinqExtras', method: 'storage_find_all', options: {store: store, ids: ids}}).then(function(res) {
          defer.resolve(res);
        }, function(err) {
          defer.reject(err);
        });
        return defer.promise;
      },
      find_changed: function() {
        var defer = RSVP.defer();
        capabilities.invoke({type: 'lingoLinqExtras', method: 'storage_find_changed', options: {}}).then(function(res) {
          defer.resolve(res);
        }, function(err) {
          defer.reject(err);
        });
        return defer.promise;
      },
      store: function(store, obj, key) {
        var defer = RSVP.defer();
        capabilities.invoke({type: 'lingoLinqExtras', method: 'storage_store', options: {store: store, record: obj}}).then(function(res) {
          defer.resolve(res);
        }, function(err) {
          defer.reject(err);
        });
        return defer.promise;
      },
      remove: function(store, id) {
        var defer = RSVP.defer();
        capabilities.invoke({type: 'lingoLinqExtras', method: 'storage_remove', options: {store: store, record_id: id}}).then(function(res) {
          defer.resolve(res);
        }, function(err) {
          defer.reject(err);
        });
        return defer.promise;
      }
    },
    track_error: function(message) {
      LingoLinq.track_error(message);
    }
  }).create();
  capabilities.device_id = function() {
    var device_id = extras.get_stashes().get_raw('lingolinqDeviceId');
    if(!device_id) {
      // Try to migrate from legacy device id key, if present, to preserve continuity
      var legacy_device_id = extras.get_stashes().get_raw('coughDropDeviceId');
      if(legacy_device_id) {
        device_id = legacy_device_id;
      } else {
        // http://cordova.apache.org/docs/en/6.x/reference/cordova-plugin-device/index.html#deviceuuid
        device_id = (window.device && window.device.uuid) || ((new Date()).getTime() + Math.random()).toString();
        var readable = capabilities.readable_device_name;
        device_id = device_id + " " + readable;
      }
    }
    extras.get_stashes().persist_raw('lingolinqDeviceId', device_id);
    return device_id;
  };

  $.realAjax = $.ajax;
  function fakeXHR(xhr) {
    var res = {status: 0};
    if(xhr && xhr.status) {
      var res = {
        readyState: xhr.readyState,
        responseJSON: xhr.responseJSON,
        responseText: xhr.responseText,
        status: xhr.status,
        statusText: xhr.statusText,
      };
      if(xhr.getResponseHeader && xhr.getResponseHeader('BROWSER_TOKEN')) {
        res.browserToken = xhr.getResponseHeader('BROWSER_TOKEN');
      }
    }
    res.getAllResponseHeaders = function() { return null; };
    return res;
  }

  $.ajax = function(opts) {
    // TODO: on expired token, try refreshing the token and
    // if that succeeds, re-attempt the process
    var _this = this;
    var args = [];
    var options = arguments[0];
//     var clean_options = {};
    if(typeof(arguments[0]) == 'string') {
      options = arguments[1];
      options.url = options.url || arguments[0];
    }

    var original_options = {}
    for(var key in options) {
      original_options[key] = options[key];
    }
    original_options.attempt = (original_options.attempt || 1);
    if(options.url && options.url.match(/\/api\/v\d+\/boards\/.+%2F.+/)) {
      options.url = options.url.replace(/%2F/, '/');
    }
    if(!options.timeout) {
      if(original_options.attempt <= 1 && options.type == 'GET') {
        options.timeout = 8000;
      } else {
        options.timeout = 20000;
      }
      if(options.type == 'POST' && options.url && options.url.match(/s3\.amazonaws/)) {
        // don't timeout for remote uploads
        options.timeout = null;
      }
    }
//     ['async', 'cache', 'contentType', 'context', 'crossDomain', 'data', 'dataType', 'error', 'global', 'headers', 'ifModified', 'isLocal', 'mimeType', 'processData', 'success', 'timeout', 'type', 'url'].forEach(function(key) {
//       if(options[key]) {
//         clean_options[key] = options[key];
//       }
//     });
//     args.push(clean_options);

    // Had to change this to a single promise because iOS 
    // seems to fail silently on chained promises sometimes
    return new RSVP.Promise(function(ajax_resolve, ajax_reject) {
      var prefix = location.protocol + "//" + location.host;
      if(capabilities.installed_app && capabilities.api_host) {
        prefix = capabilities.api_host;
      }
      if(options.url && options.url.indexOf(prefix) === 0) {
        options.url = options.url.substring(prefix.length);
      }
      if(options.url && options.url.match(/^\//)) {
        if(options.url && options.url.match(/^\/(api\/v\d+\/|token)/) && capabilities.installed_app && capabilities.api_host) {
          options.url = capabilities.api_host + options.url;
        }
        options.headers = options.headers || {};
        options.headers['X-INSTALLED-LINGOLINQ'] = (!!capabilities.installed_app).toString();
        
        // Resolve token: capabilities first, then session, then stashes (avoids race after login).
        // One definition, utils/request_identity.js request_token: utils/board_download.js keys and
        // checks a board download by the same token, so a download is never shared across sessions
        // (Codex review of #1322). Same order and same 'none'/'' handling as the code it replaced.
        // A caller that must send one particular token that is not the session's names it as options.auth_token
        // (components/login-form.js confirm_2fa: a sign-in still waiting for its 2FA code, audit LL-fc1fe3578e).
        // It is sent exactly as given, in place of request_token's answer.
        var token = options.auth_token || request_token(capabilities, LingoLinq.session, extras.get_stashes());
        // (capabilities is updated below when the token came from the session or the stash.)
        // Keeping capabilities in step keeps later requests, and the board-download key, on this token.
        // A named auth_token is never copied there: it is not the session's token.
        if(token && !options.auth_token && capabilities && capabilities.access_token !== token) {
          capabilities.access_token = token;
        }
        // Add Authorization header with defensive checks for token validity
        if(token) {
          var token_preview = token.substring(0, 10) + '...';
          options.headers['Authorization'] = "Bearer " + token;
          options.headers['X-Device-Id'] = capabilities.device_id();
          options.headers['X-LingoLinq-Version'] = window.LingoLinq.VERSION;
          if(window.LingoLinq && (window.LingoLinq.DEBUG || localStorage.getItem('debug_tokens') === 'true')) {
            console.log('[extras.ajax] Adding Authorization header', {
              url: options.url,
              token_preview: token_preview,
              has_device_id: !!capabilities.device_id()
            });
          }
        } else if(window.LingoLinq && (window.LingoLinq.DEBUG || localStorage.getItem('debug_tokens') === 'true')) {
          console.warn('[extras.ajax] No valid access_token available for request', {
            url: options.url,
            has_capabilities: !!capabilities,
            access_token_value: capabilities ? (capabilities.access_token || 'undefined') : 'capabilities undefined',
            auth_settings: extras.get_stashes().get_object('auth_settings', true) ? 'exists' : 'missing'
          });
        }
        if(LingoLinq.protected_user || extras.get_stashes().get('protected_user')) {
          options.headers['X-SILENCE-LOGGER'] = 'true';
        }
        options.headers['X-SUPPORTS-REMOTE-BUTTONSET'] = 'true';
        options.headers['X-SUPPORTS-REMOTE-ENCRYPTION'] = 'true';
        if(LingoLinq.session && LingoLinq.session.get('as_user_id')) {
          options.headers['X-As-User-Id'] = LingoLinq.session.get('as_user_id');
        }
        if(window.ApplicationCache) {
          options.headers['X-Has-AppCache'] = "true";
        }
        if(LingoLinq.session && LingoLinq.session.get('logging_codes')) {
          var codes = LingoLinq.session.get('logging_codes') || [];
          var too_old = (new Date()).getTime() - (68 * 60 * 1000);
          codes.forEach(function(code) {
            if(code.code && code.user_id && code.timestamp > too_old) {
              options.headers['X-Logging-Code-For-' + code.user_id] = code.code;
            }
          });
        }
      }

      var success = options.success;
      var error = options.error;
      options.success = null;
      options.error = null;
      var error_prep = function(xhr, message, data) {
        if(xhr.responseJSON && !xhr.responseJSON.errors) {
          var response = xhr.responseJSON;
          response.errors = [JSON.parse(xhr.responseText)];
          response.errors[0].parsed = true;
          xhr.responseText = JSON.stringify(response);
          xhr.responseJSON = response;
        }

      };
      var raw_request = $.realAjax(options); watch_jquery_request(raw_request, window.persistence); var res = raw_request.then(function(data, message, xhr) { // item 0.1: counted against the running sync only (utils/sync_counters.js)
        if(typeof(data) == 'string') {
          data = {text: data};
        }
        if(data && data.error && data.status && !data.ok) {
          if(data.invalid_token && !extras.get_app_state().get('speak_mode')) {
            // force a login prompt for invalid tokens
            session.force_logout(i18n.t('session_expired', "This session has expired, please log back in"));
          } else {
            console.log("ember ajax returned error: " + data.status + ": " + data.error + " (" + options.url + ")");
            if(error) {
              error_prep(xhr, message, data);
              error.call(this, xhr, message, data);
              // The bowels of ember aren't expecting $.ajax to return a real
              // promise and so they don't catch the rejection properly, which
              // potentially causes all sorts of unexpected uncaught errors.
              // NOTE: this means that any LingoLinq code should not use the error parameter
              // if it expects to receive a proper promise.
              // TODO: raise an error somehow if the caller provides an error function
              // and expects a proper promise in response.
              return ajax_resolve(null);
              // return RSVP.resolve(null);
            } else {
              // var rej = RSVP.reject({
              //   stack: data.status + ": " + data.error + " (" + options.url + ")",
              //   fakeXHR: fakeXHR(xhr),
              //   message: message,
              //   result: data
              // });
              // rej.then(null, function() { });
              // return rej;
              return ajax_reject({
                stack: data.status + ": " + data.error + " (" + options.url + ")",
                fakeXHR: fakeXHR(xhr),
                message: message,
                result: data
              });

            }
          }
        } else {
          if(typeof(data) == 'string') {
          }
          if(data === '' || data === undefined || data === null) {
            data = {};
          }
          data.meta = (data.meta || {});
          data.meta.fakeXHR = fakeXHR(xhr);
          delete data.meta.fakeXHR['responseJSON'];
          $.ajax.meta_push({url: options.url, method: options.type, meta: data.meta});
          if(data.meta.remote_upload) {
            // Stash the create response's single-use upload params keyed by the new
            // record's id, so save_record can look up ITS create's params directly
            // (deterministic, no timer). The response shape is {<model>: {id}, meta};
            // find the model object and key on its id. Consumed (deleted) on read.
            for(var _mk in data) {
              if(_mk !== 'meta' && data[_mk] && data[_mk].id) {
                $.ajax.upload_params_push(data[_mk].id, data.meta.remote_upload);
                break;
              }
            }
          }
          if(success) {
            success.call(this, data, message, xhr);
          }
          ajax_resolve(data);
          // return data;
        }
      }, function(xhr, message, result) {
        if((result == 'timeout' || result == '') && xhr.status === 0 && xhr.readyState === 0) {
          if((original_options.attempt <= 2 && original_options.type == 'GET') || original_options.attempt <= 1) {
            // try failed GET requests twice, POST/PUT requests once
            original_options.attempt = (original_options.attempt || 1) + 1
            // return new RSVP.Promise(function(res, rej) {
              runLater(function() {
                $.ajax(original_options).then(function(r) {
                  ajax_resolve(r);
                  // res(r);
                }, function(e) {
                  ajax_reject(e);
                  // rej(e);
                });
              }, 500);
            // });
            return;
          }
        }
        error_prep(xhr, message, result);
        if(xhr.responseJSON && xhr.responseJSON.error) {
          result = xhr.responseJSON.error;
        }
        console.log("ember ajax error: " + xhr.status + ": " + result + " (" + options.type + " " + options.url + ")");
        /* A DEAD SESSION ENDS IN A LOGIN PROMPT, NOT IN A BROKEN PAGE (2026-10-09).
           After the inactivity window every request answers 400 + `invalid_token`
           (app/models/device.rb:285-297) and there is NO browser refresh path — the only
           endpoint is integration-only (config/routes.rb:86) — so the session is simply over.
           Nothing acted on that: the sibling check at :297 lives in the SUCCESS continuation
           (an HTTP 200 carrying an error body) and a real 400 lands here instead, and the
           route-level handlers each do their own thing with the rejection
           (routes/user.js:108-110 sends 400 to the error page and stops it bubbling), so the
           user sat on "Failed to load" with no way back.
           HERE, because this is the one point every caller crosses — the Ember Data adapter,
           persistence.ajax and component-level ajax alike — so it covers the routes that
           swallow a rejection and the routes that intercept it, in one place.
           GUARDED THE SAME WAY :297 IS: never in speak mode, where throwing an AAC user to a
           login screen mid-sentence is worse than the stale page. `logout_under_way` makes it
           fire once: a page issues several requests at a time and they all fail together, and
           force_logout opens a modal. It is NOT `invalid_token` alone: sync's check_token(false)
           sets that flag on a dead token without logging out, and keying the de-dupe on it
           skipped every logout afterwards: auth intact, every request failing, no login prompt. */
        /* `typeof` CHECKED, not called straight: `./session` is a Proxy over `LingoLinq.session`
           that returns undefined for EVERY property until app-state's setup_controller assigns
           the service (utils/session.js). This runs on every ajax failure, boot-time ones
           included, so calling it bare would throw a TypeError inside the error handler and
           swallow the real failure. Same defence app-state.js:585 uses on this service. */
        var dead_session = (typeof session.dead_session_response === 'function') && session.dead_session_response(xhr);
        var already_dead = (typeof session.logout_under_way === 'function') && session.logout_under_way();
        /* A FAILURE FOR A TOKEN THIS TAB NO LONGER USES says nothing about the session it has now
           (Scot's review of #1141, item 3): a request sent with the old token can fail after the person
           has signed back in, and logging out then ended the new session. `token` is what this request
           carried (set above); services/session.js#_checked_token_is_current is the test check_token's
           answers already use. No token, or no session yet: unchanged. */
        var stale_token = (typeof session._checked_token_is_current === 'function') && !session._checked_token_is_current(token);
        if(dead_session && !already_dead && !stale_token && !extras.get_app_state().get('speak_mode')) {
          session.force_logout(i18n.t('session_expired', "This session has expired, please log back in"), token);
        }
        if(error) {
          xhr.responseJSON = xhr.responseJSON || {error: 'unknown error ' + result};
          // Ember is expecting an error message, even if the response isn't JSON
          error.call(this, xhr, message, result);
        }
        ajax_reject({
          fakeXHR: fakeXHR(xhr),
          message: message,
          result: result
        });
        // var rej = RSVP.reject({
        //   fakeXHR: fakeXHR(xhr),
        //   message: message,
        //   result: result
        // });
        // rej.then(null, function() { });
        // return rej;
      });
      res.then(null, function() { });
      return res;
    });
  };
  $.ajax.metas = [];
  // Deterministic, timer-free store of single-use S3 upload params, keyed by the
  // created record's id. Populated at response time (below), consumed by
  // content-grabbers#save_record via the exact record id — so no clock is involved
  // and it never fails on a slow machine or a busy runloop the way the time-windowed
  // `metas` slot did.
  //
  // The map and its LRU order live in CLOSURE variables, not on `$.ajax`. Specs
  // replace `$.ajax` wholesale with a stub, which drops any state parked on it — a
  // `take` that re-read `$.ajax.upload_params_by_id` on each call then blew up on
  // `undefined[id]` under test. Closing over them keeps push/take working against the
  // same store no matter what happens to `$.ajax`.
  //
  // Entries are normally consumed (deleted) on read, but a create whose upload never
  // runs — a rejected save, a closed modal, an offline blip — would otherwise leave
  // its params here for the rest of the session. These are SIGNED S3 credentials, so
  // retaining them indefinitely in a page-reachable object is worth avoiding on its
  // own, quite apart from the leak. Evict oldest-first past a small cap; an id that
  // falls out just takes the `pending` + time-windowed meta fallback in save_record,
  // which is the same path as before this store existed.
  var upload_params_by_id = {};
  var upload_params_order = [];
  var upload_params_max = 25;
  // Exposed for debugging/back-compat only — never reassigned, so the alias below
  // stays live. Read through `upload_params_take`, which is the supported accessor.
  $.ajax.upload_params_by_id = upload_params_by_id;
  $.ajax.upload_params_push = function(id, params) {
    if(id == null) { return; }
    if(!upload_params_by_id[id]) { upload_params_order.push(id); }
    upload_params_by_id[id] = params;
    while(upload_params_order.length > upload_params_max) {
      var stale = upload_params_order.shift();
      delete upload_params_by_id[stale];
    }
  };
  // Single-use read: returns the params for `id` and forgets them (both the map and
  // the eviction order), so callers never have to keep the two in sync themselves.
  $.ajax.upload_params_take = function(id) {
    if(id == null) { return null; }
    var params = upload_params_by_id[id];
    if(params) {
      delete upload_params_by_id[id];
      var idx = upload_params_order.indexOf(id);
      if(idx !== -1) { upload_params_order.splice(idx, 1); }
    }
    return params || null;
  };
  $.ajax.meta_push = function(opts) {
    var now = (new Date()).getTime();
    opts.ts = now;
    if (opts.method) {
      opts.method = String(opts.method).toUpperCase();
    }

    var metas = $.ajax.metas || [];
    var new_list = [];
    var res = null;
    metas.forEach(function(meta) {
      // Keep FRESH entries; drop stale ones. The prior condition was inverted
      // (`meta.ts < now - 1000` KEPT entries OLDER than the window and discarded
      // FRESH ones), so a just-received response's meta was wiped out by the very
      // next response's meta_push. That silently broke image uploads: save_record
      // reads the create response's `remote_upload` params from here right after
      // `object.save()` resolves, but a concurrent board-image response pruned them
      // first — leaving the image `pending` with no S3 url (the photo showed from
      // local cache, then vanished on reload).
      //
      // Upload-param metas (create responses carrying `remote_upload`) get a much
      // longer window: save_record's read can be delayed well past a second when the
      // runloop is saturated by a board render or the create payload is large (a full
      // word-art / webcam data URL), and losing the params there is exactly what
      // stranded images as `pending`. These metas are rare (user-driven data-URL
      // creates, never the parallel http-image suggestions), so the longer retention
      // costs almost nothing. Everything else keeps the original 1s window so we
      // don't hold each response's fakeXHR around. See
      // docs/task-management/2026-07-24-webcam-image-upload-null-url.md.
      var keep_ms = (meta.meta && meta.meta.remote_upload) ? 30000 : 1000;
      if(!meta.ts || meta.ts >= now - keep_ms) {
        new_list.push(meta);
      }
    });
    new_list.push(opts);
    $.ajax.metas = new_list;
  };
  function metaUrlPath(u) {
    if(!u || typeof u !== 'string') { return u; }
    var s = u;
    if(s.indexOf('http://') === 0 || s.indexOf('https://') === 0) {
      s = s.replace(/^https?:\/\/[^/?#]+/, '');
    }
    var q = s.indexOf('?');
    if(q !== -1) { s = s.substring(0, q); }
    return s;
  }
  $.ajax.meta = function(method, store, id) {
    var res = null;
    if (method) {
      method = String(method).toUpperCase();
    }
    var metas = $.ajax.metas || [];
    // TODO: pluralize correctly using same ember library
    var url = "/api/v1/" + store + "s";
    if(capabilities.installed_app && capabilities.api_host) {
      url = capabilities.api_host + url;
    }
    if(id) { url = url + "/" + id; }
    var expectedPath = metaUrlPath(url);
    metas.forEach(function(meta) {
      var metaPath = metaUrlPath(meta.url);
      if(meta.method == method && (metaPath === expectedPath || url == meta.url || (store == meta.model && id == meta.id))) {
        res = meta.meta;
      }
    });
    return res;
  };
  extras.meta = $.ajax.meta;
  extras.meta_push = $.ajax.meta_push;
  extras.upload_params_by_id = $.ajax.upload_params_by_id;
  extras.upload_params_take = $.ajax.upload_params_take;

  window.lingoLinqExtras = extras;
  if(!extras.storage && extras.prototype && extras.prototype.storage) {
    extras.storage = extras.prototype.storage;
  }
  // capabilities.init returns setup_database()'s promise. dbman.setup_database
  // has no timeout (dbman.js:534-627); onblocked only alerts. A pending-forever
  // open leaves extras.enable uncalled, Ember deferred, and production
  // #loading_box in place (app-state.js:629 is the only remover). iPad
  // standalone is the reported case; timeout only there so desktop IDB
  // upgrades are unchanged.
  extras.init_timeout_ms = function(opts) {
    if(opts && opts.timeout_ms != null) { return opts.timeout_ms; }
    if(capabilities.browserless || (typeof navigator !== 'undefined' && navigator.standalone)) {
      return 8000;
    }
    return 0;
  };
  extras.start_after_device_init = function(opts) {
    opts = opts || {};
    var timeoutMs = extras.init_timeout_ms(opts);
    var invoke = opts.invoke || function() {
      return capabilities.invoke({type: 'lingoLinqExtras', method: 'init'});
    };
    var settled = false;
    var finish = function(err) {
      if(settled) { return; }
      settled = true;
      if(err) {
        extras.set('offline_available', false);
      }
      extras.enable();
    };
    var timer = null;
    if(timeoutMs > 0) {
      timer = setTimeout(function() {
        finish({error: 'capabilities init timed out'});
      }, timeoutMs);
    }
    invoke().then(function() {
      if(timer) { clearTimeout(timer); }
      finish();
    }, function(err) {
      if(timer) { clearTimeout(timer); }
      finish(err || {error: 'capabilities init failed'});
    });
  };
  extras.advance.watch('device', function() {
    extras.start_after_device_init();
  });

  var status_listener = function(e) {
    var list = [];
    for(var idx in (e.statuses || {})) {
      var name = idx;
      var code = e.statuses[idx].code;
      var dormant = e.statuses[idx].dormant;
      var val = code;
      var active = false;
      var disabled = true;
      if(name == 'eyex') {
        if(code == 2)          { val = "connected";                         disabled = false;
        } else if(code == -1)  { val = "stream init failed";
        } else if(code == 3)   { val = "waiting for data";   active = true; disabled = false;
        } else if(code == 5)   { val = "disconnected";
        } else if(code == 1)   { val = "trying to connect";                 disabled = false;
        } else if(code == -2)  { val = "version too low";
        } else if(code == -3)  { val = "version too high";
        } else if(code == 4)   { val = "data received";      active = true; disabled = false;
        } else if(code == 10)  { val = "initialized";                       disabled = false;
        } else if(code == -10) { val = "init failed";
        } else if(code == -4) { val = "device disconnected";
        } else if(code == -5) { val = "tracking paused";     active = true; disabled = false; dormant = true;
        } else if(code == -6) { val = "user not detected";   active = true; disabled = false; dormant = true;
        }
      } else if(name == 'eyetribe') {
        if(code == 'not_initialized') {
        } else if(code == 'not_tracking') {       active = true; disabled = false;
        } else if(code == 'fully_tracking') {     active = true; disabled = false;
        } else if(code == 'partial_tracking') {   active = true; disabled = false;
        }
      }
      if(e.statuses[idx]) {
        list.push({
          name: name,
          status: val,
          code: code,
          active: active,
          dormant: dormant,
          disabled: disabled
        });
      }
    }
    emberSet(capabilities.eye_gaze, 'statuses', list);
  };
  extras.set('status_listener', status_listener);
  $(document).on('eye-gaze-status', status_listener);
})();

window.time_log = function(str) {
  var stamp = Math.round((((new Date()).getTime() / 1000) % 100) * 100) / 100;
  console.log(str + "  :" + stamp);
};

// Static service registry for app_state and stashes
var extras = window.lingoLinqExtras;
extras._services = {
  appState: null,
  stashes: null
};
extras.register_services = function(appStateService, stashesService) {
  if(appStateService) { extras._services.appState = appStateService; }
  if(stashesService) { extras._services.stashes = stashesService; }
};
extras.get_app_state = function() {
  return extras._services.appState || app_state;
};
extras.get_stashes = function() {
  return extras._services.stashes || stashes;
};

export default window.lingoLinqExtras; import { request_token } from './request_identity'; // at the end so no baselined lint row shifts (.eslint-todo)
import { watch_jquery_request } from './sync_counters'; // item 0.1
