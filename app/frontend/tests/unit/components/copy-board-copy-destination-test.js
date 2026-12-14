import RSVP from 'rsvp';
import EmberObject from '@ember/object';
import Service from '@ember/service';
import { settled } from '@ember/test-helpers';
import { module, test } from 'qunit';
import { setupTest } from '../../helpers';

/* WHOSE ACCOUNT MAKE A COPY COPIES INTO (staging P15 follow-up, docs/task-management/2026-12-13_copy-board-home-options.md).
 * The dialog now looks up the opening selection from init(), and the `user` it hands to the copy (tweakBoard ->
 * controllers/application.js copy_board -> copying-board -> editManager.copy_board) is that looked-up record. Before,
 * current_user stayed null and the copy fell back to appState.currentUser. These pin the destination, including when
 * the person switches users while an earlier lookup is still pending: a late answer for a user no longer selected
 * must not replace the current one. */
function board() {
  return EmberObject.create({ id: 'home-root', key: 'example/home-root', name: 'Home', prefix: null, locale: 'en', buttons: [] });
}

function person(id, preferred) {
  return EmberObject.create({
    id: id,
    stats: { board_set_ids: [] },
    enabled_protected_sources: [],
    subscription: {},
    preferences: { preferred_symbols: preferred, sidebar_boards: [], home_board: { id: 'other-root' } }
  });
}

module('Unit | Component | copy-board copy destination', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    var closed = this.closed = [];
    var lookups = this.lookups = [];
    var answers = this.answers = {};
    this.owner.lookup('service:store').findRecord = function(type, id) {
      lookups.push(type + ':' + id);
      return answers[id] ? answers[id].promise : RSVP.reject(new Error('no answer for ' + id));
    };
    this.owner.register('service:modal', Service.extend({
      getSettingsFor() { return null; },
      close(payload) { closed.push(payload); }
    }));
    this.me = person('self', 'original');
    this.kid = person('1_2', 'opensymbols');
    // The session user supervises Test Student. Passed as the component's own appState: the harness has already
    // created service:app-state (tests/helpers/index.js primeAllServices), so a registered replacement is ignored.
    this.appState = EmberObject.create({
      sessionUser: EmberObject.create({
        supervisees: [{ id: '1_2' }],
        known_supervisees: [{ id: '1_2', user_name: 'test_student', name: 'Test Student', edit_permission: true }],
        managed_orgs: []
      }),
      currentUser: this.me,
      label_locale: 'en'
    });
  });

  function open(context, selected_user_name) {
    return context.owner.factoryFor('component:copy-board').create({
      earlyLiveLinksDelayMs: 0,
      appState: context.appState,
      model: { board: board(), selected_user_name: selected_user_name }
    });
  }

  test('Make a Copy For a supervisee looks that person up and copies into their account', async function(assert) {
    this.answers['1_2'] = RSVP.defer();
    this.answers['1_2'].resolve(this.kid);
    var component = open(this, 'test_student');
    await settled();
    assert.deepEqual(this.lookups, ['user:1_2'], 'the pre-selected supervisee is looked up');
    assert.strictEqual(component.get('current_user'), this.kid, 'the supervisee is the destination');
    assert.strictEqual(component.get('symbol_library'), 'opensymbols', "the supervisee's preferred library is preselected");
    component.send('tweakBoard', 'links_copy');
    assert.strictEqual(this.closed.length, 1, 'the dialog closed with a decision');
    assert.strictEqual(this.closed[0].user, this.kid, 'the copy is for the supervisee');
    component.destroy();
  });

  test("switching to me while the supervisee's lookup is pending copies into my account", async function(assert) {
    this.answers['1_2'] = RSVP.defer();
    this.answers.self = RSVP.defer();
    this.answers.self.resolve(this.me);
    var component = open(this, 'test_student');
    await settled();
    component.send('updateCurrentlySelectedId', 'self');
    await settled();
    assert.strictEqual(component.get('current_user'), this.me, 'my lookup answered first');
    this.answers['1_2'].resolve(this.kid);
    await settled();
    assert.deepEqual(this.lookups, ['user:1_2', 'user:self'], 'both lookups ran');
    assert.strictEqual(component.get('currently_selected_id'), 'self');
    assert.strictEqual(component.get('current_user'), this.me, "the supervisee's late answer is ignored");
    assert.strictEqual(component.get('symbol_library'), 'original', 'and does not preselect their library');
    assert.false(component.get('loading'), 'my lookup is finished');
    component.send('tweakBoard', 'links_copy');
    assert.strictEqual(this.closed[0].user, this.me, 'the copy is for me');
    component.destroy();
  });

  test("a supervisee's lookup that fails after I switched to me does not mark my lookup failed", async function(assert) {
    this.answers['1_2'] = RSVP.defer();
    this.answers.self = RSVP.defer();
    this.answers.self.resolve(this.me);
    var component = open(this, 'test_student');
    await settled();
    component.send('updateCurrentlySelectedId', 'self');
    await settled();
    this.answers['1_2'].reject(new Error('offline'));
    await settled();
    assert.false(component.get('error'), 'no error is shown for my lookup');
    assert.strictEqual(component.get('current_user'), this.me);
    component.destroy();
  });

  test("the supervisee's delayed library preselect does not land after I switched to me", async function(assert) {
    assert.expect(5);
    // Hold the dialog's 100 ms re-apply timers so they run in a known order. Restored exactly (own property on
    // window), and every held timer is run before the test ends.
    var descriptor = Object.getOwnPropertyDescriptor(window, 'setTimeout');
    var real = window.setTimeout;
    var held = [];
    window.setTimeout = function(fn, ms) {
      if (ms === 100) { held.push(fn); return 0; }
      return real.apply(window, arguments);
    };
    try {
      this.answers['1_2'] = RSVP.defer();
      this.answers['1_2'].resolve(this.kid);
      this.answers.self = RSVP.defer();
      this.answers.self.resolve(this.me);
      var component = open(this, 'test_student');
      await settled();
      assert.strictEqual(component.get('symbol_library'), 'opensymbols', "the supervisee's library is preselected");
      component.send('updateCurrentlySelectedId', 'self');
      await settled();
      assert.strictEqual(component.get('symbol_library'), 'original', 'my library is preselected');
      assert.strictEqual(held.length, 2, "one re-apply timer for the supervisee's answer, one for mine");
      held.shift()();
      assert.strictEqual(component.get('symbol_library'), 'original', "the supervisee's re-apply does not replace mine");
      held.shift()();
      assert.strictEqual(component.get('symbol_library'), 'original', 'mine still applies');
      component.destroy();
    } finally {
      held.splice(0).forEach(function(fn) { fn(); });
      if (descriptor) {
        Object.defineProperty(window, 'setTimeout', descriptor);
      } else {
        delete window.setTimeout;
      }
    }
  });
});
