import { module, test } from 'qunit';
import RSVP from 'rsvp';
import EmberObject from '@ember/object';
import Service from '@ember/service';
import { settled, waitUntil } from '@ember/test-helpers';
import { setupTest } from '../../helpers';

/* THE COPY DIALOGS, OPENED THE WAY THE APP OPENS THEM, KNOW WHO THE COPY IS FOR
 * (docs/task-management/2026-12-13_copy-dialogs-premium-symbols.md).
 *
 * Make a Copy (components/copy-board.js) is opened with a board (board-preview, board-detail, application#copy_board)
 * and picks its person while it is being created. It loads that person only in an observer, and Ember does not run
 * observers for values set during init, so the person was never loaded: no PCS, SymbolStix or LessonPix in the list,
 * no home-board, sidebar or board-set check, and the copy went to appState.currentUser instead of the person shown.
 * Preselecting the person's preferred library on open is NOT part of this: both dialogs open on "Default symbols" as
 * before, and a pick preselects as before.
 *
 * Set Home Board (components/set-as-home.js) is opened from a board with no user_id (board-actions, board-detail). Its
 * selected_user returned null for no pick, though its buttons and owned_by_user treat no pick as yourself, so the
 * list had no protected library and the preference was not preselected.
 *
 * The older tests (symbol-library-lessonpix-test.js) open copy-board with no board and set-as-home with a user_id, so
 * neither reached these paths. */

var PREMIUM = ['lessonpix', 'pcs', 'symbolstix'];

function ids(list) { return (list || []).map(function(l) { return l.id; }); }

function person(id, user_name, sources, preferred) {
  return EmberObject.create({
    id: id, user_name: user_name,
    preferences: { preferred_symbols: preferred, sidebar_boards: [], home_board: {} },
    subscription: {},
    enabled_protected_sources: sources,
    stats: { board_set_ids: [] },
    supervisees: [], known_supervisees: [], managed_orgs: []
  });
}

// A board with no linked boards, so the dialog loads no board tree.
function plainBoard() {
  return EmberObject.create({ id: '1_9', key: 'other/board', user_name: 'other', name: 'Board', prefix: null, locale: 'en', buttons: [], linked_boards: [] });
}

module('Unit | Component | copy dialogs opened for a person', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    this.owner.register('service:modal', Service.extend({ getSettingsFor() { return null; } }));
  });

  // The copies the dialog sends: register before the dialog is created.
  function sentCopies(owner) {
    var closed = [];
    owner.register('service:modal', Service.extend({ getSettingsFor() { return null; }, close(payload) { closed.push(payload); } }));
    return closed;
  }

  // Opened as the app opens it: with a board, so the person is picked during init.
  async function makeACopy(owner, appState, model, records) {
    var asked = [];
    owner.lookup('service:store').findRecord = function(type, id) {
      asked.push(id);
      return RSVP.resolve(records[id]);
    };
    var comp = owner.factoryFor('component:copy-board').create({ appState: appState, model: Object.assign({ board: plainBoard() }, model) });
    await settled();
    await waitUntil(function() { return !!comp.get('current_user'); }, { timeout: 1000 }).catch(function() { });
    return { comp: comp, asked: asked };
  }

  test('Make a Copy for yourself: loads you and offers your premium libraries, still opening on Default symbols', async function(assert) {
    assert.expect(5);
    var me = person('1_1', 'me', PREMIUM.slice(), 'pcs');
    var appState = EmberObject.create({ sessionUser: me, currentUser: me, label_locale: 'en' });
    var res = await makeACopy(this.owner, appState, {}, { self: me });
    assert.deepEqual(res.asked, ['self'], 'the person shown ("me") is loaded');
    assert.strictEqual(res.comp.get('current_user'), me, 'the dialog knows who the copy is for');
    assert.deepEqual(PREMIUM.filter(function(lib) { return ids(res.comp.get('symbol_libraries')).indexOf(lib) !== -1; }), PREMIUM, 'PCS, SymbolStix and LessonPix are offered');
    assert.true(res.comp.get('self_currently_selected'), '"me" is the selection the copy uses for shares');
    assert.strictEqual(res.comp.get('symbol_library'), 'original', 'it still opens on Default symbols');
    res.comp.destroy();
  });

  test('Make a Copy opened for a supervisee (share-board passes their name): the copy is for them, not the current user', async function(assert) {
    assert.expect(4);
    var kidRow = { id: '1_2', user_name: 'kid', edit_permission: true };
    var me = person('1_1', 'me', [], 'original');
    me.set('supervisees', [kidRow]);
    me.set('known_supervisees', [kidRow]);
    var kid = person('1_2', 'kid', PREMIUM.slice(), 'symbolstix');
    var appState = EmberObject.create({ sessionUser: me, currentUser: me, label_locale: 'en' });
    var closed = sentCopies(this.owner);
    var res = await makeACopy(this.owner, appState, { selected_user_name: 'kid' }, { '1_2': kid });
    assert.deepEqual(res.asked, ['1_2'], 'the preselected supervisee is loaded');
    assert.strictEqual(res.comp.get('current_user'), kid, 'the dialog knows the copy is for the supervisee');
    assert.strictEqual(res.comp.get('symbol_library'), 'original', 'it still opens on Default symbols');
    res.comp.send('tweakBoard', 'keep_links');
    assert.strictEqual((closed[0] || {}).user, kid, 'the copy is sent for the supervisee');
    res.comp.destroy();
  });

  test('Make a Copy while speaking as a supervisee you can edit: the copy is for them, as it always went to them', async function(assert) {
    assert.expect(3);
    var kidRow = { id: '1_2', user_name: 'kid', edit_permission: true };
    var me = person('1_1', 'me', [], 'original');
    me.set('supervisees', [kidRow]);
    me.set('known_supervisees', [kidRow]);
    var kid = person('1_2', 'kid', PREMIUM.slice(), 'original');
    var appState = EmberObject.create({ sessionUser: me, currentUser: kid, label_locale: 'en' });
    var closed = sentCopies(this.owner);
    var res = await makeACopy(this.owner, appState, {}, { '1_2': kid });
    assert.deepEqual(res.asked, ['1_2'], 'the supervisee being spoken as is picked and loaded');
    assert.strictEqual(res.comp.get('current_user'), kid, 'the dialog knows the copy is for them');
    res.comp.send('tweakBoard', 'keep_links');
    assert.strictEqual((closed[0] || {}).user, kid, 'the copy is sent for them');
    res.comp.destroy();
  });

  // Their set and sidebar copies need edit rights (users_controller.rb#replace_board), so the dialog does not pick
  // someone you can only supervise, and the copy is for you, as the dialog shows.
  test('Make a Copy while speaking as a supervisee you can only supervise: the copy is for you, as the dialog shows', async function(assert) {
    assert.expect(3);
    var kidRow = { id: '1_2', user_name: 'kid', edit_permission: false };
    var me = person('1_1', 'me', [], 'original');
    me.set('supervisees', [kidRow]);
    me.set('known_supervisees', [kidRow]);
    var kid = person('1_2', 'kid', PREMIUM.slice(), 'original');
    var appState = EmberObject.create({ sessionUser: me, currentUser: kid, label_locale: 'en' });
    var closed = sentCopies(this.owner);
    var res = await makeACopy(this.owner, appState, {}, { self: me, '1_2': kid });
    assert.deepEqual(res.asked, ['self'], '"me" is picked and loaded');
    assert.strictEqual(res.comp.get('current_user'), me, 'the dialog shows the copy is for you');
    res.comp.send('tweakBoard', 'keep_links');
    assert.strictEqual((closed[0] || {}).user, me, 'the copy is sent for you');
    res.comp.destroy();
  });

  test('Make a Copy: after a failed lookup, Try Again looks the person up again', async function(assert) {
    assert.expect(4);
    var me = person('1_1', 'me', PREMIUM.slice(), 'original');
    var calls = 0;
    this.owner.lookup('service:store').findRecord = function() {
      calls++;
      return calls === 1 ? RSVP.reject({ error: 'offline' }) : RSVP.resolve(me);
    };
    var appState = EmberObject.create({ sessionUser: me, currentUser: me, label_locale: 'en' });
    var comp = this.owner.factoryFor('component:copy-board').create({ appState: appState, model: { board: plainBoard() } });
    await settled();
    assert.true(comp.get('error'), 'the failed lookup shows its error');
    comp.send('retry_user_lookup');
    await settled();
    assert.strictEqual(calls, 2, 'the person is looked up again');
    assert.false(comp.get('error'), 'the error is gone');
    assert.strictEqual(comp.get('current_user'), me, 'the person is loaded');
    comp.destroy();
  });

  test('Make a Copy: a slow lookup for an earlier pick does not replace a later pick', async function(assert) {
    assert.expect(2);
    var kidRow = { id: '1_2', user_name: 'kid', edit_permission: true };
    var me = person('1_1', 'me', [], 'original');
    me.set('supervisees', [kidRow]);
    me.set('known_supervisees', [kidRow]);
    var kid = person('1_2', 'kid', PREMIUM.slice(), 'original');
    var slowKid = RSVP.defer();
    this.owner.lookup('service:store').findRecord = function(type, id) {
      return id === '1_2' ? slowKid.promise : RSVP.resolve(me);
    };
    var appState = EmberObject.create({ sessionUser: me, currentUser: me, label_locale: 'en' });
    var comp = this.owner.factoryFor('component:copy-board').create({ appState: appState, model: { board: plainBoard(), selected_user_name: 'kid' } });
    comp.send('updateCurrentlySelectedId', 'self');
    await settled();
    assert.strictEqual(comp.get('current_user'), me, 'the later pick ("me") is loaded');
    slowKid.resolve(kid);
    await settled();
    assert.strictEqual(comp.get('current_user'), me, "the earlier pick's late answer is ignored");
    comp.destroy();
  });

  test('Make a Copy: a copy button does nothing while the person is still loading', async function(assert) {
    assert.expect(2);
    var me = person('1_1', 'me', [], 'original');
    var closed = [];
    this.owner.register('service:modal', Service.extend({ getSettingsFor() { return null; }, close(payload) { closed.push(payload); } }));
    var pending = RSVP.defer();
    this.owner.lookup('service:store').findRecord = function() { return pending.promise; };
    var appState = EmberObject.create({ sessionUser: me, currentUser: me, label_locale: 'en' });
    var comp = this.owner.factoryFor('component:copy-board').create({ appState: appState, model: { board: plainBoard() } });
    comp.send('tweakBoard', 'keep_links');
    assert.strictEqual(closed.length, 0, 'no copy is sent while "Checking user..." shows');
    pending.resolve(me);
    await settled();
    comp.send('tweakBoard', 'keep_links');
    assert.strictEqual((closed[0] || {}).user, me, 'once loaded, the copy is for the person shown');
    comp.destroy();
  });

  // Guard (passes today): a fix that offers premium libraries to everyone must fail here.
  test('Make a Copy for someone without premium symbols offers none of them', async function(assert) {
    assert.expect(2);
    var me = person('1_1', 'me', [], 'pcs');
    var appState = EmberObject.create({ sessionUser: me, currentUser: me, label_locale: 'en' });
    var res = await makeACopy(this.owner, appState, {}, { self: me });
    assert.deepEqual(PREMIUM.filter(function(lib) { return ids(res.comp.get('symbol_libraries')).indexOf(lib) !== -1; }), [], 'no protected library is offered');
    assert.strictEqual(res.comp.get('symbol_library'), 'original', 'a PCS preference they cannot use is not preselected');
    res.comp.destroy();
  });

  function setHome(owner, sessionUser, model) {
    return owner.factoryFor('component:set-as-home').create({
      appState: EmberObject.create({ sessionUser: sessionUser }),
      stashes: { get: function() { return null; } },
      model: Object.assign({ board: EmberObject.create({ user_name: 'other', key: 'other/board' }) }, model)
    });
  }

  test('Set Home Board opened from a board (no user_id): it is for you and offers your premium libraries, still opening on Default symbols', async function(assert) {
    assert.expect(3);
    var me = person('1_1', 'me', PREMIUM.slice(), 'lessonpix');
    var comp = setHome(this.owner, me, {});
    assert.strictEqual(comp.get('selected_user'), me, 'no pick is yourself, as its buttons already treat it');
    assert.deepEqual(PREMIUM.filter(function(lib) { return ids(comp.get('symbol_libraries')).indexOf(lib) !== -1; }), PREMIUM, 'PCS, SymbolStix and LessonPix are offered');
    await settled();
    assert.strictEqual(comp.get('symbol_library'), 'original', 'it still opens on Default symbols');
    comp.destroy();
  });

  test('Set Home Board for a supervisor opened from a board (no user_id): it is for the supervisor', function(assert) {
    assert.expect(1);
    var kidRow = { id: '1_2', user_name: 'kid', edit_permission: true, enabled_protected_sources: [] };
    var me = person('1_1', 'me', PREMIUM.slice(), 'original');
    me.set('supervisees', [kidRow]);
    me.set('known_supervisees', [kidRow]);
    var comp = setHome(this.owner, me, { user_id: null });
    assert.strictEqual(comp.get('selected_user'), me, 'no pick is the supervisor, as copy_as_home and set_as_home use');
    comp.destroy();
  });

  // Guard (passes today).
  test('Set Home Board for someone without premium symbols offers none of them', async function(assert) {
    assert.expect(2);
    var me = person('1_1', 'me', [], 'pcs');
    var comp = setHome(this.owner, me, {});
    assert.deepEqual(PREMIUM.filter(function(lib) { return ids(comp.get('symbol_libraries')).indexOf(lib) !== -1; }), [], 'no protected library is offered');
    await settled();
    assert.strictEqual(comp.get('symbol_library'), 'original', 'a PCS preference they cannot use is not preselected');
    comp.destroy();
  });
});
