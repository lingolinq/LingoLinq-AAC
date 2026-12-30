import { module, test } from 'qunit';
import RSVP from 'rsvp';
import $ from 'jquery';
import { setupTest } from '../../helpers';
import { queryLog } from 'frontend/tests/helpers/ember_helper';
import { save_listed_preferences } from 'frontend/utils/preference_save';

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
});
