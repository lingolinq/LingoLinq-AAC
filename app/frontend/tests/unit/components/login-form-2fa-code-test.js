import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { settled } from '@ember/test-helpers';
import { setupTest } from '../../helpers';
import capabilities from '../../../utils/capabilities';
import LingoLinq from 'frontend/app';
import i18n from '../../../utils/i18n';

/* THE CODE SCREEN WORKS FROM THE TOKEN IT KEEPS, NOT FROM THE SAVED SESSION. A sign-in still waiting
 * for its 2FA code is not saved as the session (services/session.js confirm_authentication, #1403),
 * so the "Confirm Login" screen must hold that token itself (prompt_2fa.token), send it with the
 * code, and save only the confirmed token the server returns. */
module('Unit | Component | login-form 2FA code', function(hooks) {
  setupTest(hooks);

  var savedToken;
  hooks.beforeEach(function() {
    savedToken = Object.getOwnPropertyDescriptor(capabilities, 'access_token');
  });
  hooks.afterEach(function() {
    if(savedToken) {
      Object.defineProperty(capabilities, 'access_token', savedToken);
    } else {
      delete capabilities.access_token;
    }
  });

  function form(owner, attrs) {
    return owner.factoryFor('component:login-form').create(attrs);
  }

  test('an unconfirmed sign-in opens the code prompt with its own token', function(assert) {
    var confirmed = [];
    var comp = form(this.owner, {
      session: EmberObject.create({ confirm_authentication: function(res) { confirmed.push(res); return RSVP.resolve(); } })
    });
    comp.handle_auth({ access_token: 'pending-token', user_name: 'judy', missing_2fa: true, set_2fa: 'otpauth://totp/LingoLinq:judy:?secret=ABC' });
    assert.strictEqual(comp.get('prompt_2fa.token'), 'pending-token');
    assert.strictEqual(comp.get('prompt_2fa.uri'), 'otpauth://totp/LingoLinq:judy:?secret=ABC');
    // Pins only that handle_auth itself installs nothing; the guard against saving the unconfirmed
    // sign-in is services/session.js confirm_authentication, tested in tests/utils/session-test.js.
    assert.deepEqual(confirmed, [], 'handle_auth does not install the sign-in itself');
  });

  test('confirming the code sends the kept token and saves the confirmed one', async function(assert) {
    var urls = [];
    var confirmed = [];
    var handled = [];
    var comp = form(this.owner, {
      persistence: EmberObject.create({
        ajax: function(url) {
          urls.push(url);
          return RSVP.resolve({ authenticated: true, valid_2fa: true, token: { access_token: 'confirmed-token', user_name: 'judy' } });
        }
      }),
      session: EmberObject.create({ confirm_authentication: function(res) { confirmed.push(res); return RSVP.resolve(); } }),
      handle_auth: function(res) { handled.push(res); }
    });
    comp.set('prompt_2fa', { needed: true, token: 'pending-token' });
    comp.set('code_2fa', '123456');
    comp.send('confirm_2fa');
    await settled();
    assert.strictEqual(urls.length, 1);
    var query = new URL(urls[0], 'http://localhost').searchParams;
    assert.false(query.has('access_token'), 'the kept token is not in the URL; it is the Authorization header (login-form-2fa-token-header-test.js)');
    assert.strictEqual(query.get('2fa_code'), '123456', 'and the code');
    assert.deepEqual(confirmed.map(function(t) { return t.access_token; }), ['confirmed-token'], 'only the confirmed token is installed');
    assert.strictEqual(confirmed[0].missing_2fa, undefined);
    assert.deepEqual(handled.map(function(t) { return t.access_token; }), ['confirmed-token']);
    assert.deepEqual(comp.get('status_2fa'), { confirmed: true });
  });
});

/* THE DEVICE STEP NEVER SAVES THE CACHED ACCOUNT. "Trust this Device" used to load the store's `self`
 * record and save all of it. After a sign-in from the "Please Log Back In" dialog that record can still
 * be the previous session's account (the user a masqueraded session was viewing, or whoever was signed
 * in before), so its name, email and device settings were written onto the account now signed in (found
 * by the #1415 review, reproduced 2026-11-30). Reloading the record first does not help: Ember Data
 * merges the reply into it, and the server leaves some fields out. So the step fetches the signed-in
 * account's own data with a plain request and sends back only this device's settings with the trust
 * answer, listed as the one preference it changes (utils/trust_choice.js save_device_trust). */
module('Unit | Component | login-form device step', function(hooks) {
  setupTest(hooks);

  var savedToken, savedStore;
  hooks.beforeEach(function() {
    savedToken = Object.getOwnPropertyDescriptor(capabilities, 'access_token');
    savedStore = Object.getOwnPropertyDescriptor(LingoLinq, 'store');
  });
  hooks.afterEach(function() {
    if(savedToken) { Object.defineProperty(capabilities, 'access_token', savedToken); } else { delete capabilities.access_token; }
    if(savedStore) { Object.defineProperty(LingoLinq, 'store', savedStore); } else { delete LingoLinq.store; }
  });

  // The store, holding a cached `self` record for `cachedId` with the given name. Records every read and save.
  function storeWith(cachedId, touched) {
    var cached = EmberObject.create({
      id: 'self',
      global_id: cachedId,
      name: cachedId === 'admin-id' ? 'Test Admin' : 'Test Student',
      preferences: { device: { voice: { voice_uri: 'cached-voice' } } },
      save: function() { touched.push('save'); return RSVP.resolve(this); }
    });
    return {
      cached: cached,
      store: {
        findRecord: function() { touched.push('findRecord'); return RSVP.resolve(cached); },
        peekRecord: function(type, id) { return (type === 'user' && id === 'self') ? cached : null; }
      }
    };
  }

  // The signed-in account's own data, as the server sends it for this device.
  var SERVER_DEVICE = { id: 'device-id', name: 'Classroom iPad', voice: { voice_uris: ['server-voice'] }, scanning: true };

  function deviceStep(owner, signedInId, ajax, sessionProps) {
    var props = {
      stashes: EmberObject.create({ get_object: function() { return { user_id: signedInId }; } }),
      persistence: EmberObject.create({ ajax: ajax })
    };
    if(sessionProps) { props.session = EmberObject.create(sessionProps); }
    var comp = owner.factoryFor('component:login-form').create(props);
    var successes = [];
    var send = comp.send;
    comp.send = function(name) {
      if(name === 'login_success') { successes.push(arguments[1]); return; }
      return send.apply(this, arguments);
    };
    return { comp: comp, successes: successes };
  }

  function server(requests, opts) {
    opts = opts || {};
    return function(url, args) {
      requests.push({ url: url, args: args });
      if(args.type === 'GET') {
        if(opts.getFails) { return RSVP.reject({ error: 'down' }); }
        if(opts.getAnswer) { return RSVP.resolve(opts.getAnswer); }
        return RSVP.resolve({ user: { id: 'admin-id', name: 'Test Admin', email: 'admin@example.com', preferences: { device: SERVER_DEVICE } } });
      }
      return opts.putFails ? RSVP.reject({ error: 'down' }) : RSVP.resolve({ user: {} });
    };
  }

  test('"Trust this Device" sends this device\'s own settings and the answer, never the cached account', async function(assert) {
    var touched = [];
    var s = storeWith('target-id', touched);
    Object.defineProperty(LingoLinq, 'store', { configurable: true, writable: true, value: s.store });
    capabilities.access_token = 'signed-in-token';
    var requests = [];
    var step = deviceStep(this.owner, 'admin-id', server(requests));
    var before = Math.round(Date.now() / 1000);
    step.comp.send('login_followup', true);
    await settled();
    assert.deepEqual(touched, [], 'the cached account is neither loaded nor saved');
    assert.deepEqual(requests.map(function(r) { return r.args.type + ' ' + r.url; }), ['GET /api/v1/users/self', 'PUT /api/v1/users/self']);
    var put = requests[1].args;
    assert.ok(/application\/json/.test(put.contentType), 'sent as JSON, so booleans and the key list arrive intact');
    var body = JSON.parse(put.data);
    assert.deepEqual(Object.keys(body.user).sort(), ['preference_keys', 'preferences'], 'no name, email or other account field');
    assert.deepEqual(body.user.preference_keys, ['device']);
    assert.deepEqual(Object.keys(body.user.preferences), ['device']);
    var device = body.user.preferences.device;
    assert.deepEqual(device.voice, SERVER_DEVICE.voice, 'the signed-in account\'s own device settings, not the cached ones');
    assert.true(device.scanning);
    assert.true(device.long_token);
    assert.true(device.asserted);
    assert.ok(device.long_token_chosen_at >= before, 'the answer\'s time, in seconds');
    assert.ok(device.long_token_chosen_at <= before + 5, 'not in milliseconds');
    assert.deepEqual(step.successes, [true], 'and sign-in continues');
    assert.strictEqual(s.cached.get('preferences.device.long_token'), undefined, 'another account\'s cached record is left alone');
  });

  test('"This is a Shared Device" sends the answer off, and the cached record of the same account follows it', async function(assert) {
    var touched = [];
    var s = storeWith('admin-id', touched);
    Object.defineProperty(LingoLinq, 'store', { configurable: true, writable: true, value: s.store });
    capabilities.access_token = 'signed-in-token';
    var requests = [];
    var step = deviceStep(this.owner, 'admin-id', server(requests));
    step.comp.send('login_followup', false);
    await settled();
    assert.deepEqual(touched, [], 'not loaded or saved through the store');
    assert.false(JSON.parse(requests[1].args.data).user.preferences.device.long_token);
    assert.false(s.cached.get('preferences.device.long_token'), 'the offline shell reads this (utils/offline_shell.js)');
    assert.true(s.cached.get('preferences.device.asserted'));
    assert.deepEqual(step.successes, [true]);
  });

  test('a failed read of the account shows the error and sends nothing', async function(assert) {
    var touched = [];
    var s = storeWith('target-id', touched);
    Object.defineProperty(LingoLinq, 'store', { configurable: true, writable: true, value: s.store });
    capabilities.access_token = 'signed-in-token';
    var requests = [];
    var step = deviceStep(this.owner, 'admin-id', server(requests, { getFails: true }));
    step.comp.send('login_followup', true);
    await settled();
    assert.deepEqual(requests.map(function(r) { return r.args.type; }), ['GET']);
    assert.deepEqual(step.successes, [], 'sign-in does not continue');
    assert.strictEqual(step.comp.get('login_error'), i18n.t('user_retrieve_failed', "Retrieving login settings failed"));
    assert.deepEqual(touched, []);
  });

  /* The read must be the account now signed in, with a device block. Otherwise nothing is sent: a read answered
     for someone else (a leftover masquerade sends X-As-User-Id, utils/extras.js) would put this answer on their
     account, and a reply without a device block would send the answer alone and drop the device's settings. */
  test('a read answered for another account sends nothing', async function(assert) {
    var touched = [];
    var s = storeWith('target-id', touched);
    Object.defineProperty(LingoLinq, 'store', { configurable: true, writable: true, value: s.store });
    capabilities.access_token = 'signed-in-token';
    var requests = [];
    var answer = { user: { id: 'target-id', name: 'Test Student', preferences: { device: SERVER_DEVICE } } };
    var step = deviceStep(this.owner, 'admin-id', server(requests, { getAnswer: answer }));
    step.comp.send('login_followup', true);
    await settled();
    assert.deepEqual(requests.map(function(r) { return r.args.type; }), ['GET'], 'no save');
    assert.deepEqual(step.successes, []);
    assert.strictEqual(step.comp.get('login_error'), i18n.t('user_retrieve_failed', "Retrieving login settings failed"));
  });

  /* While masquerading, the session's user_id is the account being viewed (services/session.js check_token) and
     every request is answered for it (utils/extras.js X-As-User-Id), so the save is refused before anything is sent. */
  test('a device step while masquerading sends nothing for the account being viewed', async function(assert) {
    var touched = [];
    var s = storeWith('target-id', touched);
    Object.defineProperty(LingoLinq, 'store', { configurable: true, writable: true, value: s.store });
    capabilities.access_token = 'signed-in-token';
    var requests = [];
    var answer = { user: { id: 'target-id', name: 'Test Student', preferences: { device: SERVER_DEVICE } } };
    var step = deviceStep(this.owner, 'admin-id', server(requests, { getAnswer: answer }), { user_id: 'target-id', as_user_id: 'target-id' });
    step.comp.send('login_followup', true);
    await settled();
    assert.deepEqual(requests.map(function(r) { return r.args.type; }), [], 'nothing is sent, not even the read');
    assert.deepEqual(step.successes, []);
    assert.strictEqual(step.comp.get('login_error'), i18n.t('user_retrieve_failed', "Retrieving login settings failed"));
  });

  test('a device step while masquerading with no saved login also sends nothing', async function(assert) {
    var touched = [];
    var s = storeWith('target-id', touched);
    Object.defineProperty(LingoLinq, 'store', { configurable: true, writable: true, value: s.store });
    capabilities.access_token = 'signed-in-token';
    var requests = [];
    var step = deviceStep(this.owner, null, server(requests), { user_id: 'target-id', as_user_id: 'target-id' });
    step.comp.send('login_followup', true);
    await settled();
    assert.deepEqual(requests.map(function(r) { return r.args.type; }), [], 'nothing is sent');
    assert.deepEqual(step.successes, []);
  });

  test('a read without a device block sends nothing', async function(assert) {
    var touched = [];
    var s = storeWith('target-id', touched);
    Object.defineProperty(LingoLinq, 'store', { configurable: true, writable: true, value: s.store });
    capabilities.access_token = 'signed-in-token';
    var requests = [];
    var step = deviceStep(this.owner, 'admin-id', server(requests, { getAnswer: { text: '<html>' } }));
    step.comp.send('login_followup', true);
    await settled();
    assert.deepEqual(requests.map(function(r) { return r.args.type; }), ['GET'], 'no save');
    assert.deepEqual(step.successes, []);
    assert.strictEqual(step.comp.get('login_error'), i18n.t('user_retrieve_failed', "Retrieving login settings failed"));
  });

  test('a failed save shows the error and does not continue the sign-in', async function(assert) {
    var touched = [];
    var s = storeWith('target-id', touched);
    Object.defineProperty(LingoLinq, 'store', { configurable: true, writable: true, value: s.store });
    capabilities.access_token = 'signed-in-token';
    var requests = [];
    var step = deviceStep(this.owner, 'admin-id', server(requests, { putFails: true }));
    step.comp.send('login_followup', true);
    await settled();
    assert.deepEqual(step.successes, [], 'sign-in does not continue');
    assert.strictEqual(step.comp.get('login_error'), i18n.t('user_update_failed', "Updating login settings failed"));
    assert.deepEqual(touched, []);
  });
});

/* AFTER SIGN-IN, THE IN-APP TRANSITION IS USED ONLY FOR THE ACCOUNT THE STORE ALREADY HOLDS. With the
 * auth_spa_transition flag on, login_success moves into the app without a reload, and the app reuses
 * the store's cached `self` record (services/app-state.js refresh_session_user keeps a record fetched in
 * the last 5 minutes). After a sign-in from someone else's expired session that record is the previous
 * account, so the full reload, which clears the store, is used instead (#1407). */
module('Unit | Component | login-form sign-in transition', function(hooks) {
  setupTest(hooks);

  var savedStore;
  hooks.beforeEach(function() { savedStore = Object.getOwnPropertyDescriptor(LingoLinq, 'store'); });
  hooks.afterEach(function() {
    if(savedStore) { Object.defineProperty(LingoLinq, 'store', savedStore); } else { delete LingoLinq.store; }
  });

  function eligible(owner, flag, cachedId, signedInId) {
    var cached = cachedId ? EmberObject.create({ id: 'self', global_id: cachedId }) : null;
    Object.defineProperty(LingoLinq, 'store', { configurable: true, writable: true,
      value: { peekRecord: function(type, id) { return (type === 'user' && id === 'self') ? cached : null; } } });
    var comp = owner.factoryFor('component:login-form').create({
      appState: EmberObject.create({ feature_flags: { auth_spa_transition: flag } }),
      session: EmberObject.create({ user_id: signedInId })
    });
    return comp._login_spa_eligible();
  }

  test('with the flag on, the transition is used when the cached account is the one signed in, or none is cached', function(assert) {
    assert.true(eligible(this.owner, true, 'admin-id', 'admin-id'));
    assert.true(eligible(this.owner, true, null, 'admin-id'));
  });

  test('with the flag on, a cached record of another account takes the full reload', function(assert) {
    assert.false(eligible(this.owner, true, 'target-id', 'admin-id'));
  });

  test('a cached record whose account cannot be told takes the full reload', function(assert) {
    assert.false(eligible(this.owner, true, 'self', 'admin-id'));
  });

  test('with the flag off, the full reload is used as before', function(assert) {
    assert.false(eligible(this.owner, false, 'admin-id', 'admin-id'));
  });
});
