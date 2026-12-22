import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import { protected_libraries_for, can_use_symbol_library, usable_symbol_library } from 'frontend/utils/symbol-access';
import { refresh_after_symbol_access_change } from 'frontend/utils/symbol-access';
import RSVP from 'rsvp';

/* WHICH PROTECTED SYMBOL LIBRARIES A USER MAY USE (docs/task-management/2026-12-07_lessonpix-own-account.md).
 * The server allows LessonPix to anyone who connected their own LessonPix account, and LessonPix, PCS and
 * SymbolStix to anyone with extras (User#enabled_protected_sources, Board#swap_images). The user JSON reports that
 * list as `enabled_protected_sources`; a record cached before the field existed has none, and then extras decide,
 * as every check did before. Users arrive as Ember Data records (the session user, a findRecord) and as plain
 * objects (supervisee rows, org roster rows), so both shapes are tested. */
module('Unit | Utility | symbol-access', function() {
  function record(attrs) { return EmberObject.create(attrs); }

  test('a LessonPix-only user keeps lessonpix and is refused pcs and symbolstix', function(assert) {
    assert.expect(16);
    [record({ enabled_protected_sources: ['lessonpix'], subscription: {} }), { enabled_protected_sources: ['lessonpix'] }].forEach(function(u) {
      assert.deepEqual(protected_libraries_for(u), ['lessonpix']);
      assert.true(can_use_symbol_library(u, 'lessonpix'), 'lessonpix');
      assert.false(can_use_symbol_library(u, 'pcs'), 'pcs');
      assert.false(can_use_symbol_library(u, 'pcs_hc'), 'high-contrast pcs follows pcs');
      assert.false(can_use_symbol_library(u, 'symbolstix'), 'symbolstix');
      assert.strictEqual(usable_symbol_library(u, 'lessonpix'), 'lessonpix', 'a lessonpix preference is kept');
      assert.strictEqual(usable_symbol_library(u, 'pcs'), 'original', 'a pcs preference falls back to original');
      assert.strictEqual(usable_symbol_library(u, 'symbolstix'), 'original', 'a symbolstix preference falls back to original');
    });
  });

  test('a user with extras keeps every protected library', function(assert) {
    var u = record({ enabled_protected_sources: ['lessonpix', 'pcs', 'symbolstix'], subscription: { extras_enabled: true } });
    assert.deepEqual(protected_libraries_for(u), ['lessonpix', 'pcs', 'symbolstix']);
    assert.strictEqual(usable_symbol_library(u, 'pcs'), 'pcs');
    assert.strictEqual(usable_symbol_library(u, 'symbolstix'), 'symbolstix');
    assert.strictEqual(usable_symbol_library(u, 'lessonpix'), 'lessonpix');
    assert.true(can_use_symbol_library(u, 'pcs_hc'));
  });

  test('the reported list wins over the extras flags when both are present', function(assert) {
    var u = record({ enabled_protected_sources: [], subscription: { extras_enabled: true } });
    assert.deepEqual(protected_libraries_for(u), []);
    assert.strictEqual(usable_symbol_library(u, 'pcs'), 'original');
  });

  test('a record without the field (cached before it existed) falls back to extras', function(assert) {
    var full = record({ subscription: { extras_enabled: true } });
    var row = { extras_enabled: true };
    var none = record({ subscription: {} });
    var bare = {};
    assert.deepEqual(protected_libraries_for(full), ['lessonpix', 'pcs', 'symbolstix'], 'subscription.extras_enabled');
    assert.deepEqual(protected_libraries_for(row), ['lessonpix', 'pcs', 'symbolstix'], 'extras_enabled on a row');
    assert.deepEqual(protected_libraries_for(none), [], 'no extras on a record');
    assert.deepEqual(protected_libraries_for(bare), [], 'no extras on a row');
    assert.strictEqual(usable_symbol_library(none, 'lessonpix'), 'original', 'no extras, no field: lessonpix falls back as before');
    assert.strictEqual(usable_symbol_library(full, 'pcs'), 'pcs');
  });

  test('a malformed field is treated as missing', function(assert) {
    assert.deepEqual(protected_libraries_for({ enabled_protected_sources: null, extras_enabled: true }), ['lessonpix', 'pcs', 'symbolstix']);
    assert.deepEqual(protected_libraries_for({ enabled_protected_sources: 'lessonpix' }), []);
  });

  test('libraries that are not protected, and no user, pass through', function(assert) {
    assert.expect(20);
    var u = { enabled_protected_sources: [] };
    ['original', 'opensymbols', 'arasaac', 'twemoji', 'noun-project', 'tawasol', 'photos', 'default'].forEach(function(lib) {
      assert.true(can_use_symbol_library(u, lib), lib);
      assert.strictEqual(usable_symbol_library(u, lib), lib, lib);
    });
    assert.strictEqual(usable_symbol_library(u, null), 'original', 'no preference is original');
    assert.strictEqual(usable_symbol_library(u, undefined), 'original');
    assert.deepEqual(protected_libraries_for(null), [], 'no user');
    assert.strictEqual(usable_symbol_library(null, 'lessonpix'), 'original', 'no user cannot use a protected library');
  });

  /* After a supervisee's LessonPix change the supervisor's dialogs read that supervisee from the session user's own
   * rows (set-as-home's selected_user reads appState.sessionUser.known_supervisees first), not from the reloaded
   * record, so the session user is refreshed too. */
  test("a supervisee's change reloads that record and refreshes the session user's supervisee rows", function(assert) {
    var t = { reloads: 0, session_refreshes: 0 };
    var me = record({ id: 'self', global_id: '1_7', user_name: 'example' });
    var kid = record({ id: '1_8', global_id: '1_8', user_name: 'kid' });
    kid.reload = function() { t.reloads++; return RSVP.resolve(kid); };
    me.reload = function() { t.reloads += 100; return RSVP.resolve(me); };
    var appState = record({ sessionUser: me });
    appState.refresh_session_user = function() { t.session_refreshes++; return RSVP.resolve(me); };
    refresh_after_symbol_access_change(kid, appState);
    assert.strictEqual(t.reloads, 1, 'the supervisee record is reloaded');
    assert.strictEqual(t.session_refreshes, 1, "the session user (and its supervisee rows) is refreshed");
    refresh_after_symbol_access_change(me, appState);
    assert.strictEqual(t.reloads, 1, 'your own change does not reload a record');
    assert.strictEqual(t.session_refreshes, 2, 'your own change refreshes the session user once');
  });
});
