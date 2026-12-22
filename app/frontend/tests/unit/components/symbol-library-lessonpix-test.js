import { module, test } from 'qunit';
import RSVP from 'rsvp';
import EmberObject from '@ember/object';
import Service from '@ember/service';
import { settled, waitUntil } from '@ember/test-helpers';
import { setupTest } from '../../helpers';
import SidebarEditor from 'frontend/components/sidebar-editor';

/* A USER WHO CONNECTED THEIR OWN LESSONPIX ACCOUNT, WITHOUT EXTRAS (docs/task-management/2026-12-07_lessonpix-own-account.md).
 * The server lets them use LessonPix (User#enabled_protected_sources, Board#swap_images) but not PCS or
 * SymbolStix, and reports that on the user JSON as `enabled_protected_sources`. Every symbol-library choice
 * read only the extras flags, so these users were not offered LessonPix, and a LessonPix preference was
 * silently replaced with 'original' on a copy. Each dialog is fed the shape of user it really receives:
 * the session user (an Ember Data record), a supervisee row (a plain object from the supervisees list), or a
 * findRecord result. */
module('Unit | Component | symbol libraries for a LessonPix-only user', function(hooks) {
  setupTest(hooks);

  function ids(list) { return (list || []).map(function(l) { return l.id; }); }

  function lessonpixOnlyRecord(prefs) {
    return EmberObject.create({
      id: '1_1', user_name: 'example',
      preferences: Object.assign({ preferred_symbols: 'lessonpix', sidebar_boards: [], home_board: {} }, prefs || {}),
      subscription: {},
      enabled_protected_sources: ['lessonpix'],
      stats: { board_set_ids: [] },
      supervisees: [], known_supervisees: [], managed_orgs: []
    });
  }

  function assertLessonpixOnly(assert, list, label) {
    var got = ids(list);
    assert.notStrictEqual(got.indexOf('lessonpix'), -1, label + ': LessonPix is offered');
    assert.strictEqual(got.indexOf('pcs'), -1, label + ': PCS is not offered');
    assert.strictEqual(got.indexOf('symbolstix'), -1, label + ': SymbolStix is not offered');
  }

  function setAsHome(owner, sessionUser, userId) {
    return owner.factoryFor('component:set-as-home').create({
      appState: EmberObject.create({ sessionUser: sessionUser }),
      stashes: { get: function() { return null; } },
      modal: { getSettingsFor: function() { return null; } },
      model: { board: EmberObject.create({ user_name: 'example', key: 'example/two' }), user_id: userId }
    });
  }

  test('set-as-home, for yourself: LessonPix is offered and your LessonPix preference is kept', async function(assert) {
    assert.expect(5);
    var me = lessonpixOnlyRecord();
    var comp = setAsHome(this.owner, me, 'self');
    assertLessonpixOnly(assert, comp.get('symbol_libraries'), 'self');
    comp.send('updateCurrentlySelectedId', 'self');
    assert.strictEqual(comp.get('symbol_library'), 'lessonpix', 'the copy keeps LessonPix');
    await settled();
    assert.strictEqual(comp.get('symbol_library'), 'lessonpix', 'still LessonPix after the observer runs');
    comp.destroy();
  });

  test('set-as-home, for a supervisee row: LessonPix is offered from the row, and a PCS preference falls back', async function(assert) {
    assert.expect(6);
    var kid = { id: '1_2', user_name: 'kid', preferred_symbols: 'lessonpix', enabled_protected_sources: ['lessonpix'], edit_permission: true };
    var kidPcs = { id: '1_3', user_name: 'kid2', preferred_symbols: 'pcs', enabled_protected_sources: ['lessonpix'], edit_permission: true };
    var me = EmberObject.create({ id: '1_1', user_name: 'example', preferences: {}, subscription: {},
      enabled_protected_sources: [], supervisees: [kid, kidPcs], known_supervisees: [kid, kidPcs], managed_orgs: [] });
    var comp = setAsHome(this.owner, me, '1_2');
    assert.strictEqual(comp.get('selected_user'), kid, 'reads the supervisee row');
    assertLessonpixOnly(assert, comp.get('symbol_libraries'), 'supervisee');
    comp.send('updateCurrentlySelectedId', '1_2');
    assert.strictEqual(comp.get('symbol_library'), 'lessonpix', "the supervisee's LessonPix preference is kept");
    comp.send('updateCurrentlySelectedId', '1_3');
    assert.strictEqual(comp.get('symbol_library'), 'original', 'a PCS preference the supervisee cannot use falls back');
    await settled();
    comp.destroy();
  });

  test('copy-board: LessonPix is offered, and the preselected library is one the user can use', async function(assert) {
    assert.expect(5);
    var user = lessonpixOnlyRecord({ preferred_symbols: 'pcs' });
    var store = this.owner.lookup('service:store');
    store.findRecord = function() { return RSVP.resolve(user); };
    this.owner.register('service:modal', Service.extend({ getSettingsFor() { return null; } }));
    // No board: runOpening returns early, so nothing else loads. appState is passed in: the harness has already
    // created service:app-state, so registering a replacement would be ignored.
    var comp = this.owner.factoryFor('component:copy-board').create({ model: {}, appState: EmberObject.create({
      sessionUser: EmberObject.create({ supervisees: [], known_supervisees: [], managed_orgs: [] }),
      currentUser: EmberObject.create({ id: 'self' }),
      label_locale: 'en'
    }) });
    comp.set('currently_selected_id', 'self');
    await settled();
    await waitUntil(function() { return comp.get('current_user') === user; }, { timeout: 2000 });
    assertLessonpixOnly(assert, comp.get('symbol_libraries'), 'copy-board');
    assert.strictEqual(comp.get('symbol_library'), 'original', 'a PCS preference is not preselected for a user who cannot use PCS');
    user.set('preferences.preferred_symbols', 'lessonpix');
    comp.set('current_user', null);
    comp.notifyPropertyChange('currently_selected_id');
    await settled();
    await waitUntil(function() { return comp.get('current_user') === user; }, { timeout: 2000 });
    assert.strictEqual(comp.get('symbol_library'), 'lessonpix', 'a LessonPix preference is preselected');
    comp.destroy();
  });

  test('eval-status: LessonPix is offered for the eval user', function(assert) {
    assert.expect(3);
    this.owner.register('service:modal', Service.extend({ getSettingsFor() { return null; } }));
    var comp = this.owner.factoryFor('component:eval-status').create({ model: {} });
    comp.set('user', lessonpixOnlyRecord());
    assertLessonpixOnly(assert, comp.get('symbol_libraries'), 'eval-status');
    comp.destroy();
  });

  test('assessment-settings: LessonPix is offered, PCS and high-contrast PCS are not', function(assert) {
    assert.expect(4);
    this.owner.register('service:modal', Service.extend({ getSettingsFor() { return null; } }));
    // The component reads the account from appState.currentUser; passed in, because the harness has already
    // created service:app-state and a registered replacement would be ignored.
    var me = lessonpixOnlyRecord();
    var comp = this.owner.factoryFor('component:assessment-settings').create({ model: {}, appState: EmberObject.create({ currentUser: me, sessionUser: me }) });
    var list = comp.get('symbol_libraries');
    assertLessonpixOnly(assert, list, 'assessment-settings');
    assert.strictEqual(ids(list).indexOf('pcs_hc'), -1, 'high-contrast PCS is not offered');
    comp.destroy();
  });

  // Guard (passes today): a fix that offers LessonPix to everyone must fail here.
  test('a user with neither LessonPix nor extras is offered no protected library', function(assert) {
    assert.expect(12);
    var none = lessonpixOnlyRecord();
    none.set('enabled_protected_sources', []);
    this.owner.register('service:modal', Service.extend({ getSettingsFor() { return null; } }));
    // Passed to each component as its appState (the harness's service:app-state already exists).
    var appState = EmberObject.create({ currentUser: none, sessionUser: none, label_locale: 'en' });
    var lists = {};
    var sah = setAsHome(this.owner, none, 'self');
    lists['set-as-home'] = sah.get('symbol_libraries');
    var cb = this.owner.factoryFor('component:copy-board').create({ model: {}, appState: appState });
    cb.set('current_user', none);
    lists['copy-board'] = cb.get('symbol_libraries');
    var es = this.owner.factoryFor('component:eval-status').create({ model: {} });
    es.set('user', none);
    lists['eval-status'] = es.get('symbol_libraries');
    var as = this.owner.factoryFor('component:assessment-settings').create({ model: {}, appState: appState });
    lists['assessment-settings'] = as.get('symbol_libraries');
    Object.keys(lists).forEach(function(key) {
      ['lessonpix', 'pcs', 'symbolstix'].forEach(function(lib) {
        assert.strictEqual(ids(lists[key]).indexOf(lib), -1, key + ': ' + lib + ' is not offered');
      });
    });
    [sah, cb, es, as].forEach(function(c) { c.destroy(); });
  });

  test("sidebar-editor's copy library keeps LessonPix and drops PCS for a LessonPix-only user", function(assert) {
    var copyLibrary = SidebarEditor.proto()._copyLibrary;
    assert.strictEqual(copyLibrary(lessonpixOnlyRecord()), 'lessonpix');
    assert.strictEqual(copyLibrary(lessonpixOnlyRecord({ preferred_symbols: 'pcs' })), 'original');
  });
});
