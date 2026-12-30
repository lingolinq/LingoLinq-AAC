import { module, test } from 'qunit';
import RSVP from 'rsvp';
import $ from 'jquery';
import LingoLinq from 'frontend/app';
import capabilities from 'frontend/utils/capabilities';
import { setupTest } from '../../helpers';
import { queryLog } from 'frontend/tests/helpers/ember_helper';
import { keep_queued_keys, replay_save_options, save_listed_preferences } from 'frontend/utils/preference_save';

module('Unit | Model | one-time supervisor command', function(hooks) {
  setupTest(hooks);

  function setOnline(persistence, online) {
    // Do not signal a reconnect and start the log upload timer.
    if (persistence.stashes) { persistence.stashes._was_online = undefined; }
    persistence.set('online', online);
  }

  hooks.beforeEach(function() {
    this.persistence = this.owner.lookup('service:persistence');
    this.online = this.persistence.get('online');
    this.lookup = queryLog.real_lookup;
    this.ajax = $.realAjax;
    queryLog.real_lookup = true;
    setOnline(this.persistence, true);
  });

  hooks.afterEach(function() {
    $.realAjax = this.ajax;
    queryLog.real_lookup = this.lookup;
    setOnline(this.persistence, this.online);
  });

  function account(owner, id) {
    return owner.lookup('service:store').push({ data: {
      id, type: 'user', attributes: { user_name: 'commands', preferences: { word_suggestions: false } }
    } });
  }

  for (let refused of [false, true]) {
    test((refused ? 'a refused' : 'a successful') + ' command is absent from the next preference save', async function(assert) {
      let user = account(this.owner, '1_77');
      let command = refused ? 'start-school' : 'approve-org';
      let bodies = [];
      $.realAjax = function(options) {
        if (options.type === 'PUT' && /\/api\/v1\/users\/1_77/.test(options.url)) {
          bodies.push((typeof options.data === 'string' ? JSON.parse(options.data) : options.data).user);
          if (refused && bodies.length === 1) {
            let error = { error: 'not allowed' };
            return RSVP.reject({
              status: 400, responseJSON: error, responseText: JSON.stringify(error),
              getAllResponseHeaders: () => '', getResponseHeader: () => null
            });
          }
        }
        return RSVP.resolve({ user: { id: '1_77', user_name: 'commands', preferences: {} } });
      };
      user.set('supervisor_key', command);
      if (refused) {
        await assert.rejects(user.save());
      } else {
        await user.save();
      }
      assert.notOk(user.get('supervisor_key'), 'the command is spent');
      user.set('preferences', { word_suggestions: true });
      await save_listed_preferences(user, ['word_suggestions']);
      assert.strictEqual(bodies.length, 2);
      assert.strictEqual(bodies[0].supervisor_key, command, 'the intended save still sends the command');
      assert.deepEqual(bodies[1].preference_keys, ['word_suggestions']);
      assert.true(bodies[1].preferences.word_suggestions);
      assert.notOk(bodies[1].supervisor_key, 'the preference change sends no command');
      user.rollbackAttributes();
      assert.notOk(user.get('supervisor_key'), 'Cancel cannot revive an earlier command');
    });
  }

  test('a later offline preference save does not queue a spent command for sync', async function(assert) {
    assert.expect(3);
    let storage = window.lingoLinqExtras.storage;
    let clear = () => RSVP.resolve(storage.remove('user', 'self')).catch(() => {});
    await clear();
    try {
      let user = account(this.owner, 'self');
      $.realAjax = () => RSVP.resolve({ user: { id: 'self', user_name: 'commands', preferences: {} } });
      user.set('supervisor_key', 'remove_supervisor-org');
      await user.save();
      setOnline(this.persistence, false);
      user.set('preferences', { word_suggestions: true });
      await save_listed_preferences(user, ['word_suggestions']);
      let [item] = await storage.find_all('user', ['self']);
      let data = item.data || item;
      let queued = data.raw || data;
      assert.ok(queued.changed, 'a local edit is waiting');
      assert.true(queued.preferences.word_suggestions);
      assert.notOk(queued.supervisor_key, 'there is no old reply on the saved row');
    } finally {
      await clear();
    }
  });

  test('an unsent disconnect survives a second offline edit, then sync sends it once', async function(assert) {
    assert.expect(9);
    let storage = window.lingoLinqExtras.storage;
    let clear = () => RSVP.resolve(storage.remove('user', 'self')).catch(() => {});
    await clear();
    try {
      let user = account(this.owner, 'self');
      user.set('_actual_id', '1_77');
      let command = 'remove_supervisor-org-1_23';
      let bodies = [];
      $.realAjax = function(options) {
        if (options.type === 'PUT') {
          bodies.push((typeof options.data === 'string' ? JSON.parse(options.data) : options.data).user);
        }
        return RSVP.resolve({ user: { id: 'self', user_name: 'commands', preferences: {} } });
      };
      setOnline(this.persistence, false);
      user.set('supervisor_key', command);
      await user.save();
      user.set('preferences', { word_suggestions: true });
      await save_listed_preferences(user, ['word_suggestions']);
      await user.save();
      let [item] = await storage.find_all('user', ['self']);
      let data = item.data || item;
      let queued = data.raw || data;
      assert.ok(queued.changed);
      assert.strictEqual(queued._actual_id, '1_77');
      assert.strictEqual(queued.supervisor_key, command);
      assert.strictEqual(bodies.length, 0);
      // Replay the stored row as sync_changed does, without any fields left on the live record.
      setOnline(this.persistence, true);
      user.set('supervisor_key', null);
      user.setProperties(queued);
      await user.save(replay_save_options(queued));
      await user.save();
      assert.strictEqual(bodies.length, 2);
      assert.strictEqual(bodies[0].supervisor_key, command, 'the disconnect reached the server');
      assert.true(bodies[0].preferences.word_suggestions);
      assert.notOk('supervisor_command_queued' in bodies[0], 'the queue marker stays local');
      assert.notOk(bodies[1].supervisor_key, 'later online saves do not disconnect again');
    } finally {
      await clear();
    }
  });

  test('two actual syncs only submit the self row once when the server returns the account ID', async function(assert) {
    assert.expect(8);
    let storage = window.lingoLinqExtras.storage;
    let clear = id => RSVP.resolve(storage.remove('user', id)).catch(() => {});
    let previous = this.persistence.get('sync_progress');
    let originalToken = capabilities.access_token;
    let testing = Object.getOwnPropertyDescriptor(LingoLinq, 'sync_testing');
    await clear('self');
    try {
      capabilities.access_token = 'local-test-only';
      let user = account(this.owner, 'self');
      user.set('_actual_id', '1_77');
      let command = 'remove_supervisor-org-1_23';
      let bodies = [];
      $.realAjax = function(options) {
        if (options.type === 'PUT') {
          bodies.push((typeof options.data === 'string' ? JSON.parse(options.data) : options.data).user);
        }
        return RSVP.resolve({ user: { id: '1_77', user_name: 'commands', preferences: { word_suggestions: true } } });
      };
      setOnline(this.persistence, false);
      user.set('supervisor_key', command);
      await user.save();
      user.set('preferences', { word_suggestions: true });
      await save_listed_preferences(user, ['word_suggestions']);
      assert.strictEqual(bodies.length, 0);
      setOnline(this.persistence, true);
      LingoLinq.sync_testing = true;
      this.persistence.set('sync_progress', { sync_id: 'one-command' });
      await this.persistence.sync_changed();
      assert.strictEqual(bodies.length, 1);
      assert.strictEqual(bodies[0].supervisor_key, command);
      assert.true(bodies[0].preferences.word_suggestions);
      let waiting = await this.persistence.find_changed();
      assert.notOk(waiting.some(item => item.store === 'user' && item.data.id === 'self'));
      await this.persistence.sync_changed();
      assert.strictEqual(bodies.length, 1, 'the second sync has nothing left to send');
      await user.save();
      assert.strictEqual(bodies.length, 2);
      assert.notOk(bodies[1].supervisor_key);
    } finally {
      this.persistence.set('sync_progress', previous);
      if (testing) { Object.defineProperty(LingoLinq, 'sync_testing', testing); } else { delete LingoLinq.sync_testing; }
      capabilities.access_token = originalToken;
      await clear('self');
      await clear('1_77');
    }
  });

  test('an older offline row can only carry an explicitly queued command for the same account', async function(assert) {
    assert.expect(4);
    let storage = window.lingoLinqExtras.storage;
    let find = storage.find_all;
    let prior = {
      id: 'self', _actual_id: '1_77', changed: true,
      supervisor_key: 'remove_supervisor-org-1_23', supervisor_command_queued: true
    };
    storage.find_all = () => RSVP.resolve([{ data: { raw: prior } }]);
    async function nextCommand(id) {
      let record = { user: { id: 'self', _actual_id: id, changed: true, preference_keys: ['skin'] } };
      await keep_queued_keys('user', record);
      return record.user.supervisor_key;
    }
    try {
      assert.strictEqual(await nextCommand('1_77'), prior.supervisor_key);
      assert.notOk(await nextCommand('1_88'), 'different account using this device');
      assert.notOk(await nextCommand(null), 'unknown account');
      delete prior.supervisor_command_queued;
      assert.notOk(await nextCommand('1_77'), 'old tabs left used commands on the record');
    } finally {
      storage.find_all = find;
    }
  });
});
