import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import { symbol_library_options, library_for_copy } from 'frontend/utils/symbol-access';

/* The shared pieces of the symbol-library choice (docs/task-management/2026-12-07_lessonpix-own-account.md).
 * symbol_library_options replaces the three identical list builders in set-as-home, copy-board and eval-status,
 * in their existing order. library_for_copy applies the access the server checks for each copy decision: a full
 * copy (links_copy*, User#copy_board_links) swaps as the user the copy is for; keep_links and remove_links
 * (POST /boards/:id/swap_images, boards_controller.rb:1081) swap as the caller. */
module('Unit | Utility | symbol-access options and copy decisions', function() {
  var EVERY = ['original', 'opensymbols', 'lessonpix', 'symbolstix', 'pcs', 'twemoji', 'noun-project', 'arasaac', 'tawasol'];
  function ids(list) { return (list || []).map(function(l) { return l.id; }); }

  test('the list keeps the order the three dialogs used, filtered by access', function(assert) {
    var extras = EmberObject.create({ enabled_protected_sources: ['lessonpix', 'pcs', 'symbolstix'], subscription: {} });
    var lpx = { enabled_protected_sources: ['lessonpix'] };
    var none = EmberObject.create({ enabled_protected_sources: [], subscription: {} });
    var oldExtras = { extras_enabled: true };
    assert.deepEqual(ids(symbol_library_options(extras)), EVERY, 'extras: the full list, as before');
    assert.deepEqual(ids(symbol_library_options(lpx)), EVERY.filter(function(id) { return id !== 'pcs' && id !== 'symbolstix'; }), 'LessonPix only');
    assert.deepEqual(ids(symbol_library_options(none)), EVERY.filter(function(id) { return ['lessonpix', 'pcs', 'symbolstix'].indexOf(id) === -1; }), 'neither');
    assert.deepEqual(ids(symbol_library_options(oldExtras)), EVERY, 'a row cached before the field: extras decide');
    assert.deepEqual(ids(symbol_library_options(null)), ['original', 'opensymbols', 'twemoji', 'noun-project', 'arasaac', 'tawasol'], 'no user yet');
    var names = (symbol_library_options(extras) || []).map(function(l) { return typeof l.name === 'string' && l.name.length > 0; });
    assert.deepEqual(names, EVERY.map(function() { return true; }), 'every entry has a label');
  });

  test("a full copy uses the owner's access; keep_links and remove_links use the caller's", function(assert) {
    assert.expect(9);
    var owner = { enabled_protected_sources: ['lessonpix'] };
    var caller = EmberObject.create({ enabled_protected_sources: [], subscription: {} });
    ['links_copy', 'links_copy_as_home', 'links_copy_as_sidebar'].forEach(function(decision) {
      assert.strictEqual(library_for_copy(decision, 'lessonpix', owner, caller), 'lessonpix', decision + ': the owner has LessonPix');
    });
    ['keep_links', 'remove_links'].forEach(function(decision) {
      assert.strictEqual(library_for_copy(decision, 'lessonpix', owner, caller), 'original', decision + ': the caller does not');
    });
    var extrasCaller = { enabled_protected_sources: ['lessonpix', 'pcs', 'symbolstix'] };
    assert.strictEqual(library_for_copy('keep_links', 'pcs', owner, extrasCaller), 'pcs', 'keep_links: the caller has PCS');
    assert.strictEqual(library_for_copy('links_copy', 'pcs', owner, extrasCaller), 'original', 'links_copy: the owner does not');
    assert.strictEqual(library_for_copy('links_copy', 'opensymbols', owner, caller), 'opensymbols', 'an open library passes');
    assert.strictEqual(library_for_copy('keep_links', null, owner, caller), 'original', 'no library is original');
  });
});
