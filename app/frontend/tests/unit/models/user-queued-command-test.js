import { module, test } from 'qunit';
import RSVP from 'rsvp';
import $ from 'jquery';
import LingoLinq from 'frontend/app';
import capabilities from 'frontend/utils/capabilities';
import modal from 'frontend/utils/modal';
import { setupTest } from '../../helpers';
import { queryLog } from 'frontend/tests/helpers/ember_helper';
import { save_listed_preferences } from 'frontend/utils/preference_save';

// #1704. After a normal page load the signed-in account is stored under its real id, not 'self', so the
// refresh every sync starts with writes the server's copy over the row holding the unsent change.
module('Unit | Model | supervision change waiting to be sent', function(hooks) {
  setupTest(hooks);

  const ME = '1_77';
  const OTHER = '1_88';
  const LEAVE_SCHOOL = 'remove_supervisor-org-1_23';

  hooks.beforeEach(async function() {
    this.persistence = this.owner.lookup('service:persistence');
    this.storage = window.lingoLinqExtras.storage;
    this.before = {
      online: this.persistence.get('online'), progress: this.persistence.get('sync_progress'),
      lookup: queryLog.real_lookup, ajax: $.realAjax, store: LingoLinq.store, token: capabilities.access_token,
      get_object: this.persistence.stashes.get_object, error: modal.error,
      testing: Object.getOwnPropertyDescriptor(LingoLinq, 'sync_testing')
    };
    queryLog.real_lookup = true;
    capabilities.access_token = 'local-test-only';
    LingoLinq.store = this.owner.lookup('service:store');
    LingoLinq.sync_testing = true;
    this.persistence.set('sync_progress', { sync_id: 'queued-command' });

    this.signed_in = ME;
    let test_context = this;
    let get_object = this.before.get_object;
    this.persistence.stashes.get_object = function(key) {
      if (key === 'auth_settings') {
        return { user_id: test_context.signed_in, user_name: 'u' + test_context.signed_in, access_token: 'local-test-only' };
      }
      return get_object.apply(this, arguments);
    };
    this.errors = [];
    modal.error = message => { this.errors.push(message); };

    this.puts = [];
    this.answer = () => null;
    this.account_has = {};
    $.realAjax = options => {
      let path = options.url.replace(/\?.*$/, '');
      if (options.type === 'PUT') {
        let body = (typeof options.data === 'string' ? JSON.parse(options.data) : options.data).user;
        this.puts.push({ path, body });
        let answer = this.answer(body);
        // the installed app's answers are all 200, with the real status inside
        if (answer && answer.inside) { return RSVP.resolve({ error: 'refused', status: answer.inside }); }
        if (answer && answer.user) { return RSVP.resolve({ user: Object.assign({ id: ME, user_name: 'u' + ME, preferences: {} }, answer.user) }); }
        let status = answer && (answer.status || answer);
        if (status) {
          let error = { error: 'refused', status, invalid_token: answer.invalid_token };
          return RSVP.reject({
            status, responseJSON: error, responseText: JSON.stringify(error),
            getAllResponseHeaders: () => '', getResponseHeader: () => null
          });
        }
      }
      let id = /users\/self$/.test(path) ? this.signed_in : path.split('/').pop();
      return RSVP.resolve({ user: Object.assign({ id, user_name: 'u' + id, name: 'From the server', preferences: { word_suggestions: true } }, this.account_has) });
    };
    await this.clear();
    this.online(true);
  });

  hooks.afterEach(async function() {
    await this.clear();
    this.online(this.before.online);
    this.persistence.set('sync_progress', this.before.progress);
    this.persistence.stashes.get_object = this.before.get_object;
    modal.error = this.before.error;
    $.realAjax = this.before.ajax;
    queryLog.real_lookup = this.before.lookup;
    capabilities.access_token = this.before.token;
    LingoLinq.store = this.before.store;
    if (this.before.testing) {
      Object.defineProperty(LingoLinq, 'sync_testing', this.before.testing);
    } else {
      delete LingoLinq.sync_testing;
    }
  });

  hooks.beforeEach(function() {
    this.sent = () => this.puts.map(put => put.body.supervisor_key || null);
  });

  hooks.before(function() {
    this.clear = async function() {
      for (let id of [ME, OTHER, 'self']) {
        await RSVP.resolve(this.storage.remove('user', id)).catch(() => {});
      }
      // remove() looks a user up by name, so it cannot find the row keyed 'self': leave it with nothing to send
      let rows = await RSVP.resolve(this.storage.find_all('user', ['self']));
      if (rows.length) {
        await this.storage.store('user', { id: 'self', key: 'cleared-self', changed: false, raw: { id: 'self', user_name: 'cleared-self' } });
      }
    };
    this.online = function(value) {
      // do not signal a reconnect and start the log upload timer
      if (this.persistence.stashes) { this.persistence.stashes._was_online = undefined; }
      this.persistence.set('online', value);
    };
    this.account = function(id) {
      return LingoLinq.store.push({ data: {
        id, type: 'user', attributes: { user_name: 'u' + id, name: 'Old name', preferences: { word_suggestions: false } }
      } });
    };
    // the session record as a board copy leaves it (app-state refresh_session_user): its row is keyed 'self'
    this.self_account = function() {
      return LingoLinq.store.push({ data: {
        id: 'self', type: 'user', attributes: { _actual_id: ME, user_name: 'u' + ME, name: 'Old name', preferences: { word_suggestions: false } }
      } });
    };
    this.sent_with_names = function() { return this.puts.map(put => [put.body.supervisor_key || null, put.body.name]); };
    this.offline_command = async function(user, command) {
      this.online(false);
      user.set('supervisor_key', command);
      await user.save();
      this.online(true);
    };
    this.online_command = async function(user, command) {
      user.set('supervisor_key', command);
      await user.save();
    };
    this.approve_school = async function(user) {
      let ajax = user.persistence.ajax;
      let success = modal.success;
      modal.success = () => {};
      user.persistence.ajax = function(url) {
        return /respond_to_organization$/.test(url) ? RSVP.resolve({ success: true }) : ajax.apply(this, arguments);
      };
      try {
        return await user.respondToOrganization(true);
      } finally {
        user.persistence.ajax = ajax;
        modal.success = success;
      }
    };
    this.waiting = async function() {
      return (await this.persistence.find_changed()).filter(item => item.store === 'user')
        .map(item => (item.data.raw.user || item.data.raw).supervisor_key || null);
    };
    // what a sync or a page load does first; the row is written a moment later
    this.refresh = async function(user) {
      await user.reload();
      for (let tries = 0; tries < 40; tries++) {
        let rows = await RSVP.resolve(this.storage.find_all('user', [ME]));
        let row = rows[0] && (rows[0].data || rows[0]);
        if (row && row.raw && row.raw.name === 'From the server') { return; }
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    };
  });

  test('a refresh keeps the change, and the next sync sends it once', async function(assert) {
    let user = this.account(ME);
    await this.offline_command(user, LEAVE_SCHOOL);
    assert.deepEqual(await this.waiting(), [LEAVE_SCHOOL], 'it is waiting on the device');
    await this.refresh(user);
    assert.deepEqual(this.sent(), [], 'the refresh itself sends nothing');
    await this.persistence.sync_changed();
    assert.deepEqual(this.sent(), [LEAVE_SCHOOL]);
    assert.strictEqual(this.puts[0].path, '/api/v1/users/' + ME);
    assert.strictEqual(this.puts[0].body.name, 'From the server', 'the refreshed values are not written back with old ones');
    assert.deepEqual(await this.waiting(), [], 'nothing is left waiting');
    await this.persistence.sync_changed();
    await user.save();
    assert.deepEqual(this.sent(), [LEAVE_SCHOOL, null], 'a second sync and a later save do not repeat it');
  });

  test('loading the account as self after a page load keeps the change too', async function(assert) {
    await this.offline_command(this.account(ME), LEAVE_SCHOOL);
    LingoLinq.store.unloadAll('user');
    await this.refresh(this.account('self'));
    await this.persistence.sync_changed();
    assert.deepEqual(this.sent(), [LEAVE_SCHOOL]);
  });

  test('a refused change is dropped with a message, and later saves go through', async function(assert) {
    let user = this.account(ME);
    await this.offline_command(user, LEAVE_SCHOOL);
    await this.refresh(user);
    this.answer = body => body.supervisor_key ? 400 : null;
    await this.persistence.sync_changed();
    assert.strictEqual(this.sent().filter(command => command).length, 1);
    assert.strictEqual(this.errors.length, 1, 'the person is told it did not go through');
    await this.persistence.sync_changed();
    assert.strictEqual(this.sent().filter(command => command).length, 1, 'the next sync does not try again');
    user.set('preferences', { word_suggestions: false });
    await save_listed_preferences(user, ['word_suggestions']);
    let last = this.puts[this.puts.length - 1].body;
    assert.deepEqual([last.preference_keys, last.supervisor_key], [['word_suggestions'], undefined]);
  });

  test('a server that is down leaves the change waiting for the next sync', async function(assert) {
    let user = this.account(ME);
    await this.offline_command(user, LEAVE_SCHOOL);
    await this.refresh(user);
    this.answer = () => 503;
    await assert.rejects(this.persistence.sync_changed());
    assert.strictEqual(this.errors.length, 0);
    this.answer = () => null;
    await this.refresh(user);
    await this.persistence.sync_changed();
    assert.deepEqual(this.sent(), [LEAVE_SCHOOL, LEAVE_SCHOOL]);
    assert.deepEqual(await this.waiting(), []);
  });

  for (let id of [ME, 'self']) {
    test('another account on this device never sends it (stored as ' + id + ')', async function(assert) {
      let user = this.account(id);
      if (id === 'self') { user.set('_actual_id', ME); }
      await this.offline_command(user, LEAVE_SCHOOL);
      LingoLinq.store.unloadAll('user');
      this.signed_in = OTHER;
      await this.persistence.sync_changed();
      assert.deepEqual(this.puts, [], 'nothing is sent while someone else is signed in');
      LingoLinq.store.unloadAll('user');
      this.signed_in = ME;
      await this.persistence.sync_changed();
      assert.deepEqual(this.sent(), [LEAVE_SCHOOL], 'its own account still sends it');
    });
  }

  test('two different changes made offline are both sent, in order', async function(assert) {
    let user = this.account(ME);
    await this.offline_command(user, LEAVE_SCHOOL);
    await this.offline_command(user, 'remove_supervisor-1_55');
    await this.refresh(user);
    await this.persistence.sync_changed();
    assert.deepEqual(this.sent(), [LEAVE_SCHOOL, 'remove_supervisor-1_55']);
    assert.deepEqual(await this.waiting(), []);
  });

  test('a sign-in that ended is not a refusal: the change waits', async function(assert) {
    let user = this.account(ME);
    await this.offline_command(user, LEAVE_SCHOOL);
    this.answer = () => ({ status: 400, invalid_token: true });
    let session = this.owner.lookup('service:session');
    let logout = session.force_logout;
    session.force_logout = () => {};
    try {
      await assert.rejects(this.persistence.sync_changed());
    } finally {
      session.force_logout = logout;
    }
    assert.deepEqual(this.errors, []);
    assert.deepEqual(await this.waiting(), [LEAVE_SCHOOL]);
  });

  for (let [name, answer] of [['inside a successful save', { user: { supervisor_key_refused: true } }], ['the way the installed app gets it', { inside: 400 }]]) {
    test('a refusal ' + name + ' is told and not repeated', async function(assert) {
      let user = this.account(ME);
      await this.offline_command(user, LEAVE_SCHOOL);
      await this.refresh(user);
      this.answer = body => body.supervisor_key ? answer : null;
      await this.persistence.sync_changed();
      await this.persistence.sync_changed();
      assert.deepEqual(this.sent(), [LEAVE_SCHOOL]);
      assert.strictEqual(this.errors.length, 1);
    });
  }

  test('a preference changed offline along with it is sent, and nothing else is', async function(assert) {
    let user = this.account(ME);
    await this.offline_command(user, LEAVE_SCHOOL);
    await this.refresh(user);
    this.online(false);
    user.set('preferences', { word_suggestions: false, skin: 'dark' });
    await save_listed_preferences(user, ['skin']);
    this.online(true);
    await this.refresh(user);
    await this.persistence.sync_changed();
    assert.strictEqual(this.puts.length, 1);
    assert.deepEqual([this.puts[0].body.supervisor_key, this.puts[0].body.preference_keys, this.puts[0].body.preferences],
      [LEAVE_SCHOOL, ['skin'], { skin: 'dark' }]);
    assert.deepEqual(await this.waiting(), []);
  });

  test('a change saved by an older version is sent only by the account itself', async function(assert) {
    await this.storage.store('user', { id: ME, key: 'u' + ME, changed: true,
      raw: { id: ME, user_name: 'u' + ME, key: 'u' + ME, preferences: {}, changed: true, supervisor_key: LEAVE_SCHOOL, supervisor_command_queued: true } });
    this.signed_in = OTHER;
    await this.persistence.sync_changed();
    assert.deepEqual(this.puts, []);
    this.signed_in = ME;
    await this.persistence.sync_changed();
    assert.deepEqual(this.sent(), [LEAVE_SCHOOL]);
  });

  test('an online save does not lose a change that is still waiting', async function(assert) {
    let user = this.account(ME);
    await this.offline_command(user, LEAVE_SCHOOL);
    await save_listed_preferences(user, ['word_suggestions']);
    assert.deepEqual(this.sent(), [null]);
    assert.deepEqual(await this.waiting(), [LEAVE_SCHOOL]);
  });

  // The person's newest choice wins. Each checks what was SENT: "nothing is waiting" is also true when the old
  // choice was sent last.
  const REJECT = 'remove_supervision-1_23';
  const ACCEPT = 'approve_supervision-1_23';

  test('a school invitation rejected offline, then accepted online, stays accepted', async function(assert) {
    let user = this.account(ME);
    await this.offline_command(user, REJECT);
    await this.refresh(user);
    await this.online_command(user, ACCEPT);
    await this.persistence.sync_changed();
    assert.deepEqual(this.sent(), [ACCEPT]);
  });

  test('a school invitation rejected then accepted, both offline, is only accepted', async function(assert) {
    let user = this.account(ME);
    await this.offline_command(user, REJECT);
    await this.offline_command(user, ACCEPT);
    await this.refresh(user);
    await this.persistence.sync_changed();
    assert.deepEqual(this.sent(), [ACCEPT]);
  });

  test('a supporter added offline with editing, then online without it, does not get editing', async function(assert) {
    let user = this.account(ME);
    await this.offline_command(user, 'add_edit-Bob');
    await this.refresh(user);
    await this.online_command(user, 'add-bob');
    await this.persistence.sync_changed();
    assert.deepEqual(this.sent(), ['add-bob']);
  });

  test('a supporter given editing offline, then removed online, is not added back', async function(assert) {
    this.account_has = { supervisors: [{ id: '1_55', user_name: 'bob' }] };
    let user = this.account(ME);
    await this.offline_command(user, 'add_edit-Bob');
    await this.refresh(user);
    await this.online_command(user, 'remove_supervisor-1_55');
    await this.persistence.sync_changed();
    assert.deepEqual(this.sent(), ['remove_supervisor-1_55']);
  });

  test('a school removed offline, whose invitation is then approved online, is not removed', async function(assert) {
    let user = this.account(ME);
    await this.offline_command(user, LEAVE_SCHOOL);
    await this.refresh(user);
    user.set('organizations', [{ id: '1_23', name: 'Example School', type: 'user', pending: true, invitation_id: 'i1' }]);
    let approved = await this.approve_school(user);
    assert.ok(approved, 'the approval was saved');
    await this.persistence.sync_changed();
    assert.deepEqual(this.sent(), []);
  });

  test('a removal waiting for a supporter is still sent after that person is added online', async function(assert) {
    // adding never takes editing away, so dropping the removal could leave more access than was asked for
    this.account_has = { supervisors: [{ id: '1_55', user_name: 'bob' }] };
    let user = this.account(ME);
    await this.offline_command(user, 'remove_supervisor-1_55');
    await this.refresh(user);
    await this.online_command(user, 'add-bob');
    await this.persistence.sync_changed();
    assert.deepEqual(this.sent(), ['add-bob', 'remove_supervisor-1_55']);
  });

  test('a supporter removed then added, both offline, is sent in that order', async function(assert) {
    this.account_has = { supervisors: [{ id: '1_55', user_name: 'bob' }] };
    let user = this.account(ME);
    await this.refresh(user);
    await this.offline_command(user, 'remove_supervisor-1_55');
    await this.offline_command(user, 'add-bob');
    await this.persistence.sync_changed();
    assert.deepEqual(this.sent(), ['remove_supervisor-1_55', 'add-bob']);
  });

  test('an answer to one school leaves another school\'s answer waiting', async function(assert) {
    let user = this.account(ME);
    await this.offline_command(user, 'remove_supervision-1_99');
    await this.refresh(user);
    await this.online_command(user, ACCEPT);
    assert.deepEqual(await this.waiting(), ['remove_supervision-1_99']);
  });

  test('a newer choice the server refuses does not drop the one waiting', async function(assert) {
    let user = this.account(ME);
    await this.offline_command(user, REJECT);
    await this.refresh(user);
    this.answer = () => ({ user: { supervisor_key_refused: true } });
    await this.online_command(user, ACCEPT);
    assert.deepEqual(await this.waiting(), [REJECT]);
  });

  test('a stuck account save does not hold up a board saved offline', async function(assert) {
    let user = this.account(ME);
    let board = LingoLinq.store.push({ data: { id: '1_500', type: 'board', attributes: { key: 'example/board', name: 'Example' } } });
    let find_all = this.storage.find_all;
    let release;
    let stuck = new Promise(resolve => { release = resolve; });
    let reached = false;
    this.storage.find_all = function(store) {
      if (store !== 'user') { return find_all.apply(this, arguments); }
      reached = true;
      return stuck.then(() => find_all.apply(this, arguments));
    };
    this.online(false);
    user.set('supervisor_key', LEAVE_SCHOOL);
    let account_save = user.save();
    let result;
    try {
      result = await Promise.race([
        board.save().then(() => 'saved'),
        new Promise(resolve => setTimeout(() => resolve('held up'), 3000))
      ]);
    } finally {
      release();
      this.storage.find_all = find_all;
      await account_save;
      this.online(true);
      await RSVP.resolve(this.storage.remove('board', '1_500')).catch(() => {});
    }
    assert.ok(reached, 'the account save is the one that is stuck');
    assert.strictEqual(result, 'saved');
  });

  // Rows keyed 'self'. The server's answer is stored under the real id, so nothing else marks these as sent: each
  // counts every request over several syncs.
  test("an offline edit in a 'self' row is sent once, not on every sync", async function(assert) {
    let user = this.self_account();
    this.online(false);
    user.set('name', 'New name');
    await user.save();
    this.online(true);
    for (let i = 0; i < 3; i++) { await this.persistence.sync_changed(); }
    assert.deepEqual(this.sent_with_names(), [[null, 'New name']]);
    assert.deepEqual(await this.waiting(), []);
  });

  test("a replaced choice in a 'self' row leaves its other edits to be sent once", async function(assert) {
    let user = this.self_account();
    user.set('name', 'New name');
    await this.offline_command(user, REJECT);
    await this.online_command(user, ACCEPT);
    this.puts = [];
    for (let i = 0; i < 3; i++) { await this.persistence.sync_changed(); }
    assert.deepEqual(this.sent_with_names(), [[null, 'New name']]);
    assert.deepEqual(await this.waiting(), []);
  });

  test("a refused choice in a 'self' row leaves its other edits to be sent once", async function(assert) {
    let user = this.self_account();
    user.set('name', 'New name');
    await this.offline_command(user, REJECT);
    this.answer = body => body.supervisor_key ? 400 : null;
    for (let i = 0; i < 4; i++) { await this.persistence.sync_changed(); }
    assert.deepEqual(this.sent_with_names(), [[REJECT, 'New name'], [null, 'New name']]);
    assert.strictEqual(this.errors.length, 1);
    assert.deepEqual(await this.waiting(), []);
  });

  test("a choice waiting in a 'self' row is replaced by one made from the real-id record", async function(assert) {
    await this.offline_command(this.self_account(), REJECT);
    LingoLinq.store.unloadAll('user');
    await this.online_command(this.account(ME), ACCEPT);
    await this.persistence.sync_changed();
    await this.persistence.sync_changed();
    assert.deepEqual(this.sent().filter(Boolean), [ACCEPT]);
  });

  test("approving a school from the real-id record drops leaving it from a 'self' row", async function(assert) {
    await this.offline_command(this.self_account(), LEAVE_SCHOOL);
    LingoLinq.store.unloadAll('user');
    let user = this.account(ME);
    user.set('organizations', [{ id: '1_23', name: 'Example School', type: 'user', pending: true, invitation_id: 'i1' }]);
    assert.ok(await this.approve_school(user), 'the approval was saved');
    await this.persistence.sync_changed();
    await this.persistence.sync_changed();
    assert.deepEqual(this.sent().filter(Boolean), []);
  });

  test("an edit made while a 'self' row is being sent stays waiting", async function(assert) {
    let user = this.self_account();
    this.online(false);
    user.set('name', 'New name');
    await user.save();
    this.online(true);
    let send = $.realAjax;
    let storage = this.storage;
    let edited = false;
    $.realAjax = async function(options) {
      if (options.type === 'PUT' && !edited) {
        edited = true;
        await new Promise(resolve => setTimeout(resolve, 20)); // a later `persisted` stamp
        await storage.store('user', { id: 'self', key: 'u' + ME, changed: true,
          raw: { id: 'self', _actual_id: ME, user_name: 'u' + ME, name: 'Newer name', preferences: {}, changed: true } });
      }
      return send(options);
    };
    await this.persistence.sync_changed();
    assert.ok(edited);
    assert.strictEqual((await this.waiting()).length, 1, 'the newer edit is still waiting');
    await this.persistence.sync_changed();
    assert.deepEqual(this.sent_with_names().map(put => put[1]), ['New name', 'Newer name']);
    assert.deepEqual(await this.waiting(), []);
  });

  test("another account's 'self' row is not touched", async function(assert) {
    let row = { id: 'self', _actual_id: OTHER, user_name: 'u' + OTHER, preferences: {}, changed: true,
      supervisor_key: REJECT, supervisor_command_queued: true, supervisor_command_by: OTHER };
    await this.storage.store('user', { id: 'self', key: 'u' + OTHER, changed: true, raw: row });
    await this.online_command(this.account(ME), ACCEPT);
    assert.deepEqual(await this.waiting(), [REJECT]);
  });
});
