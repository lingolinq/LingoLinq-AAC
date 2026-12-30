import * as emberDebug from '@ember/debug';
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
import { db_wait, fakeAudio } from 'frontend/tests/helpers/ember_helper';
import RSVP from 'rsvp';
import app_state from '../../utils/app_state';
import session from '../../utils/session';
import modal from '../../utils/modal';
import stashes from '../../utils/_stashes';
import persistence from '../../utils/persistence';
import EmberObject from '@ember/object';
import LingoLinq from '../../app';
import { run as emberRun, later } from '@ember/runloop';
import { sessionTarget, stashesTarget, persistenceTarget } from '../helpers/service-stub';

function tokenCheckPrefix(access_token, as_user_id) {
  var prefix = '/api/v1/token_check?access_token=' + access_token;
  if (as_user_id) {
    prefix += '&as_user_id=' + as_user_id;
  }
  return prefix;
}

function urlStartsWithTokenCheck(url, access_token, as_user_id, opts) {
  var none = (!access_token || access_token === 'none') ? 'access_token=none&' : ''; // a real token never goes in the query; no token sends exactly 'access_token=none'
  if (!url || url.indexOf('/api/v1/token_check?' + none + 'rnd=') !== 0) {
    return false;
  }
  if (url.split('access_token=').length !== (none ? 2 : 1)) {
    return false;
  }
  if (as_user_id && url.indexOf('&as_user_id=' + as_user_id) < 0) {
    return false;
  }
  return tokenCheckHeaderOk(access_token, opts);
}

describe('session', function() {
  beforeEach(function() {
    stub(sessionTarget(), 'alert', function(message) {
    });
  });
  describe("setup", function() {
    it("should expose session on LingoLinq via the DI service", function() {
      var svc = LingoLinq.session;
      expect(svc).toBeTruthy();
      expect(typeof svc.persist).toEqual('function');
      expect(typeof svc.clear).toEqual('function');
    });
  });

  describe("persist", function() {
    it("should persist to stashes", function() {
      var val = null;
      stub(stashesTarget(), 'persist_object', function(key, data, extra) {
        if(key == 'auth_settings' && extra) {
          val = data;
        }
        return RSVP.resolve();
      });
      session.persist({a: 1, b: 2});
      expect(val).toEqual({a: 1, b:2});
      session.persist({asdf: "asdf"});
      expect(val).toEqual({asdf: "asdf"});
    });
  });

  describe("clear", function() {
    it("should flush the stash with a prefix", function() {
      var prefix = null;
      stub(stashesTarget(), 'flush', function(p) {
        prefix = p;
      });
      session.clear();
      expect(prefix).toEqual('auth_');
    });
  });

  describe("authenticate", function() {
    it("should resolve on proper request", function() {
      var post_data = null;
      stub(sessionTarget(), 'hashed_password', function(password) {
        return RSVP.resolve(password);
      });
      stub(persistenceTarget(), 'ajax', function(url, args) {
        expect(url).toEqual('/token');
        post_data = args.data;
        return RSVP.resolve({
          access_token: '12345',
          user_name: 'judy'
        });
      });
      var persisted = null;
      stub(sessionTarget(), 'persist', function(data) {
        persisted = data;
      });
      var resolved = false;
      session.authenticate({
        client_secret: 'aaaaa',
        identification: 'judy',
        password: 'nunya',
        device_id: 'rrrr',
        long_token: 'long'
      }).then(function() { resolved = true; });
      waitsFor(function() { return resolved && post_data; });
      runs(function() {
        expect(post_data.grant_type).toEqual('password');
        expect(post_data.client_id).toEqual('browser');
        expect(post_data.client_secret).toEqual('aaaaa');
        expect(post_data.username).toEqual('judy');
        expect(post_data.password).toEqual('nunya');
        expect(post_data.device_id).toNotEqual(null);
        expect(post_data.long_token).toEqual('long');
        expect(post_data.mobile).toEqual('false');
        expect(persisted).toNotEqual(null);
        expect(persisted.access_token).toEqual('12345');
        expect(persisted.user_name).toEqual('judy');
      });
    });

    it("should reject on error", function() {
      var post_data = null;
      stub(sessionTarget(), 'hashed_password', function(password) {
        return RSVP.resolve(password);
      });
      stub(persistenceTarget(), 'ajax', function(url, args) {
        expect(url).toEqual('/token');
        post_data = args.data;
        return RSVP.reject({
          fakeXHR: {
            responseJSON: {
              error: "loserville"
            }
          }
        });
      });
      var persisted = null;
      stub(sessionTarget(), 'persist', function(data) {
        persisted = data;
      });
      var errored = false;
      session.authenticate({
        client_secret: 'aaaaa',
        identification: 'judy',
        password: 'nunya',
        device_id: 'rrrr',
        long_token: 'long'
      }).then(null, function() { errored = true; });
      waitsFor(function() { return errored && post_data; });
      runs(function() {
        expect(post_data.grant_type).toEqual('password');
        expect(post_data.client_id).toEqual('browser');
        expect(post_data.client_secret).toEqual('aaaaa');
        expect(post_data.username).toEqual('judy');
        expect(post_data.password).toEqual('nunya');
        expect(post_data.device_id).toNotEqual(null);
        expect(post_data.long_token).toEqual('long');
        expect(post_data.mobile).toEqual('false');
        expect(persisted).toEqual(null);
      });
    });

    // #1640: the server's rate limit answers 429 text/plain, and persistence.ajax passes no error
    // callback, so the wrapper's rejection has no responseJSON (utils/extras.js ajax_reject).
    it("should reject a rate-limited sign-in as rate_limited", function() {
      stub(sessionTarget(), 'hashed_password', function(password) {
        return RSVP.resolve(password);
      });
      stub(persistenceTarget(), 'ajax', function(url, args) {
        return RSVP.reject({fakeXHR: {status: 429, responseText: "Retry later\n"}, message: 'error', result: ''});
      });
      var rejected_with = null;
      session.authenticate({
        client_secret: 'aaaaa',
        identification: 'judy',
        password: 'nunya',
        device_id: 'rrrr'
      }).then(null, function(err) { rejected_with = err; });
      waitsFor(function() { return rejected_with; });
      runs(function() {
        expect(rejected_with.error).toEqual('rate_limited');
      });
    });
  });

  describe("restore", function() {
    beforeEach(function() {
      stashesTarget().setup();
      persistenceTarget().tokens = {};
    });
    it("should do nothing if stashes are disabled", function() {
      var called = false;
      stub(stashesTarget(), 'get_object', function() {
        called = true;
      });
      stashesTarget().set('enabled', false);
      var res = session.restore();
      expect(res).toEqual({});
      expect(called).toEqual(false);
    });

    it("should retrieve and return stashed data", function() {
      stub(stashesTarget(), 'get_object', function(key, extra) {
        if(extra && key == 'auth_settings') {
          return {
            a: 1
          };
        }
      });
      var res = session.restore();
      expect(res).toEqual({a: 1});
    });

    it("should invalidate the session if no access token found", function() {
      var called = false;
      stub(sessionTarget(), 'invalidate', function() {
        called = true;
      });
      stub(stashesTarget(), 'get_object', function(key, extra) {
        if(extra && key == 'auth_settings') {
          return {};
        }
      });
      var res = session.restore();
      expect(res).toEqual({});
      waitsFor(function() { return called; });
      runs(function() {
        expect(called).toEqual(true);
      });
    });

    it("should set session attributes", function() {
      stub(stashesTarget(), 'get_object', function(key, extra) {
        if(extra && key == 'auth_settings') {
          return {
            user_name: 'cheddar',
            access_token: '12345'
          };
        }
      });
      var res = session.restore();
      expect(res).toEqual({user_name: 'cheddar', access_token: '12345'});
      expect(session.get('isAuthenticated')).toEqual(true);
      expect(session.get('access_token')).toEqual('12345');
      expect(session.get('as_user_id')).toEqual(null);
    });

    it("should sync as_user_id on a second restore when already authenticated", function() {
      var call = 0;
      stub(stashesTarget(), 'get_object', function(key, extra) {
        if(extra && key == 'auth_settings') {
          call++;
          if(call === 1) {
            return {user_name: 'admin', access_token: '12345'};
          }
          return {
            user_name: 'communicator',
            access_token: '12345',
            as_user_id: '1_99',
            original_user_name: 'admin'
          };
        }
      });
      session.restore();
      expect(session.get('isAuthenticated')).toEqual(true);
      expect(session.get('as_user_id')).toEqual(null);
      session.restore();
      expect(session.get('as_user_id')).toEqual('1_99');
      expect(session.get('original_user_name')).toEqual('admin');
    });

    it("should confirm token validity if specified", function() {
      stub(emberDebug, 'isTesting', function() { return false; });
      stub(stashesTarget(), 'get_object', function(key, extra) {
        if(extra && key == 'auth_settings') {
          return {
            user_name: 'cheddar',
            access_token: '12345'
          };
        }
      });
      var queried = false;
      stub(persistenceTarget(), 'ajax', function(url, opts) {
        if(urlStartsWithTokenCheck(url, '12345', null, opts)) {
          queried = true;
        }
        return RSVP.resolve({authenticated: true});
      });
      var res = session.restore(true);

      expect(res).toEqual({user_name: 'cheddar', access_token: '12345'});
      expect(session.get('isAuthenticated')).toEqual(true);
      expect(session.get('access_token')).toEqual('12345');
      expect(session.get('as_user_id')).toEqual(undefined);
      waitsFor(function() { return queried; });
      runs();
    });

    it("should confirm token invalidity if specified", function() {
      stub(emberDebug, 'isTesting', function() { return false; });
      stub(stashesTarget(), 'get_object', function(key, extra) {
        if(extra && key == 'auth_settings') {
          return {
            user_name: 'cheddar',
            access_token: '12345'
          };
        }
      });
      var queried = false;
      stub(persistenceTarget(), 'ajax', function(url, opts) {
        if(urlStartsWithTokenCheck(url, '12345', null, opts)) {
          queried = true;
        }
        return RSVP.reject({});
      });
      var res = session.restore(true);

      expect(res).toEqual({user_name: 'cheddar', access_token: '12345'});
      expect(session.get('isAuthenticated')).toEqual(true);
      expect(session.get('access_token')).toEqual('12345');
      expect(session.get('as_user_id')).toEqual(undefined);
      waitsFor(function() { return queried; });
      runs();
    });

    it("should not confirm token validity if online and already checked", function() {
      stub(emberDebug, 'isTesting', function() { return false; });
      stub(stashesTarget(), 'get_object', function(key, extra) {
        if(extra && key == 'auth_settings') {
          return {
            user_name: 'cheddar',
            access_token: '12345'
          };
        }
      });
      var queried = false;
      stub(persistenceTarget(), 'ajax', function(url, opts) {
        queried = true;
      });
      persistenceTarget().tokens['12345'] = true;
      var res = session.restore();

      expect(res).toEqual({user_name: 'cheddar', access_token: '12345'});
      expect(session.get('isAuthenticated')).toEqual(true);
      expect(session.get('access_token')).toEqual('12345');
      expect(session.get('as_user_id')).toEqual(undefined);
      expect(queried).toEqual(false);
    });

    it("should log the user out if their token is expired (and they are online)", function() {
      modal.route = null;
      stub(emberDebug, 'isTesting', function() { return false; });
      stub(stashesTarget(), 'get_object', function(key, extra) {
        if(extra && key == 'auth_settings') {
          return {
            user_name: 'cheddar',
            access_token: '12345'
          };
        }
      });
      var queried = false;
      stub(persistenceTarget(), 'ajax', function(url, opts) {
        if(urlStartsWithTokenCheck(url, '12345', null, opts)) {
          queried = true;
        }
        return RSVP.resolve({authenticated: false});
      });
      var invalidated = false;
      stub(sessionTarget(), 'invalidate', function(force) {
        if(force) { invalidated = true; }
      });
      var res = session.restore(true);

      expect(res).toEqual({user_name: 'cheddar', access_token: '12345'});
      expect(session.get('isAuthenticated')).toEqual(true);
      expect(session.get('access_token')).toEqual('12345');
      expect(session.get('as_user_id')).toEqual(undefined);
      waitsFor(function() { return queried && invalidated; });
      runs();
    });

    it("should not log the user out if there is an unexpected issue confirming the token", function() {
      stub(emberDebug, 'isTesting', function() { return false; });
      var persistTarget = persistenceTarget();
      persistTarget.set('online', true);
      persistTarget.tokens = {};
      stashesTarget().set('enabled', true);
      stub(stashesTarget(), 'get_object', function(key, extra) {
        if(extra && key == 'auth_settings') {
          return {
            user_name: 'cheddar',
            access_token: '12345'
          };
        }
      });
      var queried = false;
      stub(persistTarget, 'ajax', function(url, opts) {
        if(urlStartsWithTokenCheck(url, '12345', null, opts)) {
          later(function() {
            queried = true;
          }, 50);
        }
        return RSVP.reject({authenticated: false});
      });
      var invalidated = false;
      stub(sessionTarget(), 'invalidate', function(force) {
        if(force) { invalidated = true; }
      });
      stub(sessionTarget(), 'force_logout', function() {
        invalidated = true;
      });
      var res = session.restore(true);

      expect(res).toEqual({user_name: 'cheddar', access_token: '12345'});
      expect(session.get('isAuthenticated')).toEqual(true);
      expect(session.get('access_token')).toEqual('12345');
      expect(session.get('as_user_id')).toEqual(undefined);
      waitsFor(function() { return queried; });
      runs(function() {
        expect(invalidated).toEqual(false);
      });
    });

    it("should set browserToken on success response", function() {
      persistenceTarget().set('browserToken', null);
      stub(emberDebug, 'isTesting', function() { return false; });
      stub(stashesTarget(), 'get_object', function(key, extra) {
        if(extra && key == 'auth_settings') {
          return {
            user_name: 'cheddar',
            access_token: '12345'
          };
        }
      });
      var queried = false;
      stub(persistenceTarget(), 'ajax', function(url, opts) {
        if(urlStartsWithTokenCheck(url, '12345', null, opts)) {
          queried = true;
        }
        return RSVP.resolve({authenticated: true, meta: {fakeXHR: { browserToken: '11111'}}});
      });
      var invalidated = false;
      stub(sessionTarget(), 'invalidate', function(force) {
        if(force) { invalidated = true; }
      });
      var res = session.restore(true);

      expect(res).toEqual({user_name: 'cheddar', access_token: '12345'});
      expect(session.get('isAuthenticated')).toEqual(true);
      expect(session.get('access_token')).toEqual('12345');
      expect(session.get('as_user_id')).toEqual(undefined);
      waitsFor(function() { return queried && persistenceTarget().get('browserToken'); });
      runs(function() {
        expect(invalidated).toEqual(false);
        expect(persistenceTarget().get('browserToken')).toEqual('11111');
      });
    });

    it("should set browserToken on error response", function() {
      stub(emberDebug, 'isTesting', function() { return false; });
      stub(stashesTarget(), 'get_object', function(key, extra) {
        if(extra && key == 'auth_settings') {
          return {
            user_name: 'cheddar',
            access_token: '12345'
          };
        }
      });
      var queried = false;
      stub(persistenceTarget(), 'ajax', function(url, opts) {
        if(urlStartsWithTokenCheck(url, '12345', null, opts)) {
          queried = true;
        }
        return RSVP.reject({fakeXHR: { browserToken: '11111'}});
      });
      var invalidated = false;
      stub(sessionTarget(), 'invalidate', function(force) {
        if(force) { invalidated = true; }
      });
      var res = session.restore(true);

      expect(res).toEqual({user_name: 'cheddar', access_token: '12345'});
      expect(session.get('isAuthenticated')).toEqual(true);
      expect(session.get('access_token')).toEqual('12345');
      expect(session.get('as_user_id')).toEqual(undefined);
      waitsFor(function() { return queried && persistenceTarget().get('browserToken'); });
      runs(function() {
        expect(invalidated).toEqual(false);
        expect(persistenceTarget().get('browserToken')).toEqual('11111');
      });
    });
  });

  describe("override", function() {
    it("should override correctly", function() {
      var reloaded = false;
      stub(sessionTarget(), 'reload', function() {
        reloaded = true;
      });
      var flushed = false;
      stub(stashesTarget(), 'flush', function() {
        flushed = true;
        return RSVP.resolve();
      });
      var setup = false;
      stub(stashesTarget(), 'setup', function() {
        setup = true;
      });
      var data = null;
      stub(sessionTarget(), 'persist', function(d) {
        data = d;
        return RSVP.resolve();
      });
      stub(sessionTarget(), 'restore', function() {
        return {a: 1};
      });
      session.override({user_name: "broccoli", user_id: '1_1', access_token: "123456"});
      waitsFor(function() { return flushed && setup && data; });
      runs(function() {
        expect(reloaded).toEqual(true);
        expect(flushed).toEqual(true);
        expect(setup).toEqual(true);
        expect(data).toEqual({a: 1, user_name: "broccoli", user_id: '1_1', access_token: "123456"});
      });
    });
  });

  describe("invalidate", function() {
    it("should do a simple invalidate by default", function() {
      stub(stashesTarget(), 'get_object', function(key, extra) {
        if (extra && key === 'auth_settings') {
          return null;
        }
      });
      var flushed = false;
      stub(stashesTarget(), 'flush', function() {
        flushed = true;
        return RSVP.resolve();
      });
      var setup = false;
      stub(stashesTarget(), 'setup', function() {
        setup = true;
      });
      var reloaded = false;
      stub(sessionTarget(), 'reload', function() {
        reloaded = true;
      });
      session.set('isAuthenticated', true);
      session.set('access_token', 'asdf');
      session.set('as_user_id', '12345');
      app_state.set('sessionUser', null);
      expect(app_state.get('currentUser')).toEqual(null);
      session.invalidate();
      expect(flushed).toEqual(true);
      expect(reloaded).toEqual(false);
      waitsFor(function() { return setup && !session.get('isAuthenticated'); });
      runs(function() {
        expect(session.get('access_token')).toEqual(null);
        expect(session.get('as_user_id')).toEqual(null);
      });
    });

    it("should do a full invalidate if there is a user", function() {
      app_state.set('sessionUser', EmberObject.create({
        preferences: {
          require_speak_mode_pin: true,
          speak_mode_pin: '1234'
        }
      }));
      var flushed = false;
      stub(stashesTarget(), 'flush', function() {
        flushed = true;
        return RSVP.resolve();
      });
      var setup = false;
      stub(stashesTarget(), 'setup', function() {
        setup = true;
      });
      var reloaded = false;
      stub(sessionTarget(), 'reload', function() {
        reloaded = true;
      });
      session.set('isAuthenticated', true);
      session.set('access_token', 'asdf');
      session.set('as_user_id', '12345');
      session.invalidate();
      expect(flushed).toEqual(true);
      waitsFor(function() { return setup; });
      runs(function() {
        expect(session.get('isAuthenticated')).toEqual(false);
        expect(setup).toEqual(true);
        expect(reloaded).toEqual(true);
        expect(session.get('access_token')).toEqual(null);
        expect(session.get('as_user_id')).toEqual(null);
      });
    });
  });

  describe('check_token', function() {
    it('should return a promise', function() {
      var opts = {};
      stub(persistenceTarget(), 'ajax', function(url, o) {
        return RSVP.reject({});
      });
      var res = session.check_token();
      expect(res.then).toNotEqual(undefined);
    });

    it('should query remotely', function() {
      var called = false;
      var opts = {};
      stub(persistenceTarget(), 'ajax', function(url, o) {
        expect(urlStartsWithTokenCheck(url, 'none', null, o)).toEqual(true);
        called = true;
        opts = o;
        return RSVP.reject({});
      });
      session.check_token();
      waitsFor(function() { return called; });
      runs();
    });

    it('should include as_user_id if specified', function() {
      stub(stashesTarget(), 'get_object', function(key, bool) {
        if(key == 'auth_settings') {
          return {access_token: 'happy_token', as_user_id: 'whatever'};
        }
      });
      var called = false;
      var opts = {};
      stub(persistenceTarget(), 'ajax', function(url, o) {
        expect(urlStartsWithTokenCheck(url, 'happy_token', 'whatever', o)).toEqual(true);
        called = true;
        opts = o;
        return RSVP.reject({});
      });
      session.check_token();
      waitsFor(function() { return called; });
      runs();
    });

    it('should send the none sentinel when only an in-memory token is left, through the real ajax wrapper', function() {
      // No stored login, but this tab still holds a token (another tab signed out). The wrapper
      // (utils/extras.js) still adds that token as Authorization, so the query must say 'none',
      // which token_check validates and rejects (session_controller.rb token_check).
      stub(stashesTarget(), 'get_object', function() { return null; });
      stub(sessionTarget(), 'auth_settings_fallback', function() { return null; });
      stub(capabilities, 'access_token', 'stale_token');
      persistenceTarget().set('online', true);
      // The harness's global beforeEach stubs persistence.ajax offline (helpers/ember_helper.js); call the real one.
      var real_ajax = persistenceTarget().constructor.prototype.ajax;
      stub(persistenceTarget(), 'ajax', function() { return real_ajax.apply(persistenceTarget(), arguments); });
      var sent = null;
      stub($, 'realAjax', function(o) {
        if(o.url && o.url.indexOf('/api/v1/token_check') === 0) { sent = o; }
        return RSVP.reject({});
      });
      var settled = false;
      session.check_token().then(function() { settled = true; }, function() { settled = true; });
      waitsFor(function() { return sent && settled; });
      runs(function() {
        // Precondition, not a requirement: proves the wrapper path ran and added the stale token.
        // A later fix that stops sending it may replace this line.
        expect(sent.headers['Authorization']).toEqual('Bearer stale_token');
        expect(sent.url.indexOf('/api/v1/token_check?access_token=none&rnd=')).toEqual(0);
        expect(sent.url.split('access_token=').length).toEqual(2);
        expect(sent.url.indexOf('stale_token')).toEqual(-1);
      });
    });

    it('should do nothing on error if offline', function() {
      var called = false;
      var opts = {};
      persistenceTarget().set('online', false);
      persistenceTarget().tokens['none'] = 'asdf';
      stub(persistenceTarget(), 'ajax', function(url, o) {
        called = true;
        return RSVP.reject({});
      });
      session.check_token();
      waitsFor(function() { return called; });
      runs(function() {
        // Offline reject must not mark the token confirmed (that used to skip
        // restore's later check_token(true) after a racing check_token(false)).
        // It also must not clear the cache — the online error path does that.
        expect(persistenceTarget().tokens['none']).toEqual('asdf');
      });
    });

    it('should set the browser token on error result providing token', function() {
      var called = false;
      var opts = {};
      persistenceTarget().set('online', true);
      stub(persistenceTarget(), 'ajax', function(url, o) {
        called = true;
        return RSVP.reject({fakeXHR: {browserToken: 'tokeny'}});
      });
      session.check_token();
      waitsFor(function() { return persistenceTarget().get('browserToken') == 'tokeny'; });
      runs();
    });

    it('should clear the key cache on any other error', function() {
      var called = false;
      var opts = {};
      stub(persistenceTarget(), 'ajax', function(url, o) {
        called = true;
        return RSVP.reject({});
      });
      session.check_token();
      waitsFor(function() { return persistenceTarget().tokens['none'] === false; });
      runs();
    });

    it('should set as invalid token if returned as such', function() {
      stub(stashesTarget(), 'get_object', function(key, bool) {
        if(key == 'auth_settings') {
          return {access_token: 'happy_token'};
        }
      });
      var called = false;
      var opts = {};
      stub(persistenceTarget(), 'ajax', function(url, o) {
        expect(urlStartsWithTokenCheck(url, 'happy_token', null, o)).toEqual(true);
        called = true;
        opts = o;
        return RSVP.resolve({authenticated: false});
      });
      session.check_token();
      waitsFor(function() { return session.get('invalid_token'); });
      runs();
    });

    it('should set browserToken if returned on success', function() {
      stub(stashesTarget(), 'get_object', function(key, bool) {
        if(key == 'auth_settings') {
          return {access_token: 'happy_token'};
        }
      });
      var called = false;
      var opts = {};
      stub(persistenceTarget(), 'ajax', function(url, o) {
        expect(urlStartsWithTokenCheck(url, 'happy_token', null, o)).toEqual(true);
        called = true;
        opts = o;
        return RSVP.resolve({authenticated: false, meta: {fakeXHR: {browserToken: 'jorb'}}});
      });
      session.check_token();
      waitsFor(function() { return session.get('invalid_token') && persistenceTarget().get('browserToken') == 'jorb'; });
      runs(function() {
        expect(persistenceTarget().get('browserToken')).toEqual('jorb');
      });
    });

    it('should invalidate the session if allowed', function() {
      modal.route = null;
      var invalidated = false;
      stub(sessionTarget(), 'invalidate', function() {
        invalidated = true;
      });
      stub(stashesTarget(), 'get_object', function(key, bool) {
        if(key == 'auth_settings') {
          return {access_token: 'happy_token'};
        }
      });
      var called = false;
      var opts = {};
      stub(persistenceTarget(), 'ajax', function(url, o) {
        expect(urlStartsWithTokenCheck(url, 'happy_token', null, o)).toEqual(true);
        called = true;
        opts = o;
        return RSVP.resolve({authenticated: false, meta: {fakeXHR: {browserToken: 'jorb'}}});
      });
      session.check_token(true);
      waitsFor(function() { return invalidated && session.get('invalid_token'); });
      runs(function() {
        expect(invalidated).toEqual(true);
      });
    });

    // A check that was in flight when another failure already tore the session down (utils/extras.js)
    // must not run the logout a second time: by then the token it checked is no longer stored.
    it('does not log out again when the checked token was already torn down', function() {
      modal.route = null;
      var invalidated = false;
      stub(sessionTarget(), 'invalidate', function() { invalidated = true; });
      var stored = {access_token: 'happy_token'};
      stub(stashesTarget(), 'get_object', function(key, bool) {
        if(key == 'auth_settings') { return stored; }
      });
      var settled = false;
      stub(persistenceTarget(), 'ajax', function(url, o) {
        stored = {};
        return RSVP.resolve({authenticated: false, meta: {fakeXHR: {browserToken: 'jorb'}}});
      });
      session.check_token(true).then(function() { settled = true; }, function() { settled = true; });
      waitsFor(function() { return settled; });
      runs(function() {
        expect(invalidated).toEqual(false);
      });
    });

    // The user signed back in (a new token) while a check of the OLD token was in flight: its answer
    // must not mark the new session expired (sync skips its token check on that flag).
    it('ignores the answer for a token this tab has already replaced', function() {
      modal.route = null;
      var invalidated = false;
      stub(sessionTarget(), 'invalidate', function() { invalidated = true; });
      var stored = {access_token: 'happy_token'};
      stub(stashesTarget(), 'get_object', function(key, bool) {
        if(key == 'auth_settings') { return stored; }
      });
      session.set('access_token', 'happy_token');
      var settled = false;
      stub(persistenceTarget(), 'ajax', function(url, o) {
        stored = {access_token: 'new_token'};
        session.set('access_token', 'new_token');
        session.set('invalid_token', false);
        return RSVP.resolve({authenticated: false, meta: {fakeXHR: {browserToken: 'jorb'}}});
      });
      session.check_token(true).then(function() { settled = true; }, function() { settled = true; });
      waitsFor(function() { return settled; });
      runs(function() {
        expect(invalidated).toEqual(false);
        expect(session.get('invalid_token')).toEqual(false);
      });
    });

    // Another tab logged out while this tab's check was in flight: this tab's token is dead and the
    // shared stored login is gone, so this tab logs out too instead of showing the old user's data.
    it('still logs out when another tab cleared the stored login', function() {
      modal.route = null;
      var invalidated = false;
      stub(sessionTarget(), 'invalidate', function() { invalidated = true; });
      var stored = {access_token: 'happy_token'};
      stub(stashesTarget(), 'get_object', function(key, bool) {
        if(key == 'auth_settings') { return stored; }
      });
      session.set('access_token', 'happy_token');
      stub(persistenceTarget(), 'ajax', function(url, o) {
        stored = {};
        return RSVP.resolve({authenticated: false, meta: {fakeXHR: {browserToken: 'jorb'}}});
      });
      session.check_token(true);
      waitsFor(function() { return invalidated; });
      runs(function() {
        expect(invalidated).toEqual(true);
      });
    });

    // Another tab signed in as someone else: this tab's requests already carry that token
    // (capabilities.sync_access_token copies the stored login every 2s), so the answer for it is
    // NOT stale. It must be accepted, as on develop, so this tab switches to the new user instead of
    // showing the old user's screens while acting as the new one.
    it('accepts the answer for the token this tab is sending after another tab signed in', function() {
      var stored = {access_token: 'b_token'};
      stub(stashesTarget(), 'get_object', function(key, bool) {
        if(key == 'auth_settings') { return stored; }
      });
      session.set('access_token', 'a_token');
      var refreshed = false;
      stub(app_state, 'refresh_session_user', function() { refreshed = true; });
      var original_caps_token = capabilities.access_token;
      capabilities.access_token = 'b_token';
      var settled = false;
      stub(persistenceTarget(), 'ajax', function(url, o) {
        return RSVP.resolve({authenticated: true, user_name: 'b_user', user_id: '1_2', meta: {fakeXHR: {browserToken: 'jorb'}}});
      });
      session.check_token(false).then(function() { settled = true; }, function() { settled = true; });
      waitsFor(function() { return settled && refreshed; });
      runs(function() {
        capabilities.access_token = original_caps_token;
        expect(session.get('user_name')).toEqual('b_user');
        expect(refreshed).toEqual(true);
      });
    });

    // Tearing down this tab's dead session must not erase a login another tab has just saved.
    it("the teardown leaves another tab's newer stored login alone", function() {
      var persisted = [];
      stub(sessionTarget(), 'persist', function(data) { persisted.push(data); });
      stub(stashesTarget(), 'get_object', function(key, bool) {
        if(key == 'auth_settings') { return {access_token: 'other_tab_token'}; }
      });
      session.set('access_token', 'happy_token');
      session._tear_down_dead_session();
      expect(persisted).toEqual([]);
      expect(session.get('isAuthenticated')).toEqual(false);
    });

    it('should not invalidate the session if not allowed', function() {
      var invalidated = false;
      stub(sessionTarget(), 'invalidate', function() {
        invalidated = true;
      });
      stub(stashesTarget(), 'get_object', function(key, bool) {
        if(key == 'auth_settings') {
          return {access_token: 'happy_token'};
        }
      });
      var called = false;
      var opts = {};
      stub(persistenceTarget(), 'ajax', function(url, o) {
        expect(urlStartsWithTokenCheck(url, 'happy_token', null, o)).toEqual(true);
        called = true;
        opts = o;
        return RSVP.resolve({authenticated: false, meta: {fakeXHR: {browserToken: 'jorb'}}});
      });
      session.check_token();
      waitsFor(function() { return session.get('invalid_token') && persistenceTarget().get('browserToken') == 'jorb'; });
      runs(function() {
        expect(invalidated).toEqual(false);
      });
    });

    it('stale-token: should not mark the token confirmed when the server rejects it', function() {
      stub(stashesTarget(), 'get_object', function(key, bool) {
        if(key == 'auth_settings') {
          return {access_token: 'stale_token'};
        }
      });
      persistenceTarget().tokens = {};
      stub(persistenceTarget(), 'ajax', function(url, o) {
        return RSVP.resolve({authenticated: false});
      });
      session.check_token();
      waitsFor(function() { return session.get('invalid_token'); });
      runs(function() {
        expect(persistenceTarget().tokens['stale_token']).not.toEqual(true);
      });
    });
  });

  describe('is_logout_worthy_auth_error', function() {
    it('stale-token: should treat refreshable and expired token payloads as logout-worthy', function() {
      expect(session.is_logout_worthy_auth_error({status: 400, error: 'Token needs refresh'})).toEqual(true);
      expect(session.is_logout_worthy_auth_error({status: 400, error: 'Expired token'})).toEqual(true);
      expect(session.is_logout_worthy_auth_error({result: {invalid_token: true, error: 'Token needs refresh'}})).toEqual(true);
      expect(session.is_logout_worthy_auth_error({invalid_token: true})).toEqual(true);
      expect(session.is_logout_worthy_auth_error({status: 400, error: 'Not authorized'})).toEqual(true);
      expect(session.is_logout_worthy_auth_error({status: 400, error: 'Invalid token'})).toEqual(true);
    });

    it('stale-token: should not treat timeouts or blank errors as logout-worthy', function() {
      expect(session.is_logout_worthy_auth_error({error: 'timeout'})).toEqual(false);
      expect(session.is_logout_worthy_auth_error({status: 0})).toEqual(false);
      expect(session.is_logout_worthy_auth_error({status: 500, error: 'boom'})).toEqual(false);
      expect(session.is_logout_worthy_auth_error(null)).toEqual(false);
    });
  });

  describe('force_logout', function() {
    it('stale-token: should tear down a dead session even when the force-logout modal can open', function() {
      modal.route = {};
      var opened = null;
      stub(modal, 'open', function(template, opts) {
        opened = {template: template, opts: opts};
      });
      var invalidated = false;
      stub(sessionTarget(), 'invalidate', function() {
        invalidated = true;
      });
      stub(sessionTarget(), 'persist', function() {
        return RSVP.resolve();
      });
      session.set('isAuthenticated', true);
      session.set('access_token', 'dead-token');
      session.set('token_validated', true);
      session.force_logout('session expired');
      expect(opened && opened.template).toEqual('force-logout');
      expect(session.get('access_token')).toEqual(null);
      expect(session.get('isAuthenticated')).toEqual(false);
      expect(session.get('invalid_token')).toEqual(true);
      expect(invalidated).toEqual(false);
    });

    /* BEFORE THE MODAL ROUTE EXISTS (early boot, or any time after an SPA logout, which calls
       clear_user_state -> modal.reset) force_logout falls back to alert + invalidate(true). That
       branch skipped the teardown, so neither flag changed synchronously, the ajax layer's
       de-dupe (utils/extras.js, keyed on logout_under_way) never held, and every concurrent
       dead-session 400 raised its own blocking alert and its own invalidate. */
    it('stale-token: tears down synchronously before the modal route exists, so later failures are de-duped', function() {
      modal.route = null;
      var alerts = 0;
      var invalidates = 0;
      stub(sessionTarget(), 'alert', function() { alerts++; });
      stub(sessionTarget(), 'invalidate', function() { invalidates++; });
      stub(sessionTarget(), 'persist', function() { return RSVP.resolve(); });
      session.set('isAuthenticated', true);
      session.set('invalid_token', false);
      session.force_logout('session expired');
      expect(session.logout_under_way()).toEqual(true);
      expect(alerts).toEqual(1);
      expect(invalidates).toEqual(1);
    });

    /* ANOTHER TAB SIGNED IN (Scot's review of #1141, item 3). Every tab shares the stored login. When this
       tab's old session dies with no modal route, invalidate(true) flushed every stash, so it also wiped the
       login another tab had just made, and that tab was signed out on its next load. The stored login is now
       kept when it holds a different token from the one that failed (stashes.flush(null, 'auth_'), as the
       login form already does); this tab's own dead login is still wiped. */
    function noModalLogout(storedToken, failedToken) {
      modal.route = null;
      stub(sessionTarget(), 'alert', function() { });
      stub(sessionTarget(), 'persist', function() { return RSVP.resolve(); });
      stub(sessionTarget(), 'reload', function() { });
      stub(stashesTarget(), 'setup', function() { });
      stub(stashesTarget(), 'get_object', function(key, extra) {
        if(key === 'auth_settings' && extra) { return storedToken ? {access_token: storedToken} : null; }
        return null;
      });
      var flushed = [];
      stub(stashesTarget(), 'flush', function(prefix, ignorePrefix) { flushed.push([prefix, ignorePrefix]); return RSVP.resolve(); });
      session.set('isAuthenticated', true);
      session.set('invalid_token', false);
      session.set('access_token', 'token-one');
      session.force_logout('session expired', failedToken);
      return flushed;
    }

    it('stale-token: keeps the login another tab made when this tab logs out without a dialog', function() {
      expect(noModalLogout('token-two', 'token-one')).toEqual([[null, 'auth_']]);
    });

    it('stale-token: still wipes this tab\'s own dead login', function() {
      expect(noModalLogout('token-one', 'token-one')).toEqual([[undefined, undefined]]);
    });

    it('stale-token: still wipes the stored login when it is the token that failed', function() {
      // This tab's own session token is older, but every tab was sending the stored one and it is dead too.
      expect(noModalLogout('token-two', 'token-two')).toEqual([[undefined, undefined]]);
    });
  });

  /* A NEW SIGN-IN ENDS THE DEAD SESSION'S FLAG. `invalid_token` was reset only by an async
     check_token success, so after an in-place re-login (or an SPA logout then login, which never
     reloads) it stayed true on a healthy session: the "!" session-expired badge stayed lit,
     sync skipped its token check (services/persistence.js:2222), and login.js:29 would not redirect. */
  describe('confirm_authentication', function() {
    it('stale-token: clears invalid_token once a new token is installed', function() {
      stub(sessionTarget(), 'persist', function() { return RSVP.resolve(); });
      stub(persistenceTarget(), 'store', function() { return RSVP.resolve(); });
      session.set('invalid_token', true);
      session.confirm_authentication({access_token: 'fresh-token', user_name: 'bob', user_id: '1_1'});
      expect(session.get('invalid_token')).toEqual(false);
    });

    /* Every sign-in path (password, Google pop-out, Google one-time token, Google account link)
       comes through here, so the guard lives here (#1403). The code screen keeps the token itself
       (login-form prompt_2fa.token), and the confirmed token is saved after the code is accepted. */
    it('does not install a sign-in that is still waiting for its 2FA code', function() {
      var persisted = null;
      stub(sessionTarget(), 'persist', function(data) { persisted = data; return RSVP.resolve(); });
      var stored = null;
      stub(persistenceTarget(), 'store', function(type, data, key) { stored = key; return RSVP.resolve(); });
      var stashed = [];
      stub(stashesTarget(), 'persist', function(key) { stashed.push(key); });
      stub(stashesTarget(), 'persist_object', function(key) { stashed.push(key); return RSVP.resolve(); });
      stub(capabilities, 'access_token', 'earlier-token');
      var done = false;
      session.confirm_authentication({access_token: 'pending-token', user_name: 'bob', user_id: '1_1', missing_2fa: true}).then(function() { done = true; });
      // Checked as the call returns: the pending-2FA path returns before the token is touched
      // (services/session.js confirm_authentication). Waiting first let this app instance's own startup
      // restore(), which ends in invalidate() and clears the shared token when nobody is signed in,
      // land on a loaded CI runner and fail the check for a reason unrelated to this test.
      expect(capabilities.access_token).toEqual('earlier-token');
      waitsFor(function() { return done; });
      runs(function() {
        expect(persisted).toEqual(null);
        expect(stored).toEqual(null);
        expect(stashed).toEqual([]); // no auth_settings, prior_login or just_logged_in write
      });
    });
  });

  // Kept below the `.eslint-todo` rows above so they keep their lines.
  describe("authenticate with 2FA", function() {
    /* A SIGN-IN WAITING FOR ITS 2FA CODE IS NOT A SESSION. Saving it let a reload on the
       "Confirm Login" screen restore a token the server only accepts for the code check, and the
       app opened half signed in with no way back to the code prompt (#1403). */
    it("should not save a sign-in that is still waiting for its 2FA code", function() {
      stub(sessionTarget(), 'hashed_password', function(password) {
        return RSVP.resolve(password);
      });
      stub(persistenceTarget(), 'ajax', function(url, args) {
        return RSVP.resolve({
          access_token: 'pending-token',
          user_name: 'judy',
          user_id: '1_1',
          missing_2fa: true
        });
      });
      var persisted = null;
      stub(sessionTarget(), 'persist', function(data) {
        persisted = data;
        return RSVP.resolve();
      });
      var stored = null;
      stub(persistenceTarget(), 'store', function(type, data, key) {
        stored = key;
        return RSVP.resolve();
      });
      // Outcome, not just the persist call: nothing writes the saved session by any route.
      var stashed = null;
      stub(stashesTarget(), 'persist_object', function(key, data) {
        if(key == 'auth_settings') { stashed = data; }
        return RSVP.resolve();
      });
      var result = null;
      session.authenticate({
        client_secret: 'aaaaa',
        identification: 'judy',
        password: 'nunya'
      }).then(function(res) { result = res; });
      waitsFor(function() { return result; });
      runs(function() {
        expect(result.missing_2fa).toEqual(true);
        expect(result.access_token).toEqual('pending-token');
        expect(persisted).toEqual(null);
        expect(stashed).toEqual(null);
        expect(stored).toEqual(null);
      });
    });
  });

  /* A SESSION'S MASQUERADE ENDS WITH IT (services/session.js _end_masquerade). The masquerade banner
     shows while either field is set (controllers/application.js), so both are cleared. */
  describe("masquerade ends with the session", function() {
    it("invalidate clears who was masquerading as well as who was being viewed", function() {
      stub(stashesTarget(), 'get_object', function(key, extra) {
        if (extra && key === 'auth_settings') {
          return null;
        }
      });
      stub(stashesTarget(), 'flush', function() { return RSVP.resolve(); });
      var setup = false;
      stub(stashesTarget(), 'setup', function() { setup = true; });
      stub(sessionTarget(), 'reload', function() { });
      session.set('isAuthenticated', true);
      session.set('access_token', 'asdf');
      session.set('as_user_id', 'target-user');
      session.set('original_user_name', 'admin-user');
      app_state.set('sessionUser', null);
      session.invalidate();
      waitsFor(function() { return setup && !session.get('isAuthenticated'); });
      runs(function() {
        expect(session.get('as_user_id')).toEqual(null);
        expect(session.get('original_user_name')).toEqual(null);
      });
    });

    /* The teardown keeps another tab's saved login, and must still end THIS tab's masquerade:
       clearing it only when it clears the saved login would leave it set exactly here. */
    it("the teardown ends this tab's masquerade even when it keeps another tab's saved login", function() {
      stub(stashesTarget(), 'get_object', function(key, extra) {
        if (extra && key === 'auth_settings') {
          return {access_token: 'other-tab-token', user_name: 'someone'};
        }
      });
      var persisted = false;
      stub(sessionTarget(), 'persist', function() { persisted = true; return RSVP.resolve(); });
      session.set('access_token', 'this-tab-token');
      session.set('as_user_id', 'target-user');
      session.set('original_user_name', 'admin-user');
      session._tear_down_dead_session();
      expect(persisted).toEqual(false);
      expect(session.get('as_user_id')).toEqual(null);
      expect(session.get('original_user_name')).toEqual(null);
    });
  });
});

// Imported last so the `.eslint-todo` rows above keep their lines.
import capabilities from '../../utils/capabilities';
import $ from 'jquery';

function tokenCheckHeaderOk(access_token, opts) {
  var headers = opts && opts.headers;
  var header = headers && (headers.Authorization || headers.authorization);
  if(!access_token || access_token === 'none') {
    return !header;
  }
  return header === ('Bearer ' + access_token);
}
