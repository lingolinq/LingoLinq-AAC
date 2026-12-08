import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import Service from '@ember/service';
import { setupTest } from '../../helpers';

/* WHOSE ACCESS A COPY'S SYMBOL LIBRARY IS CHECKED AGAINST (docs/task-management/2026-12-07_lessonpix-own-account.md).
 * The library is picked before the copy button, and the server checks a different user per decision: a full copy
 * swaps as the user the copy is for (User#copy_board_links), "Copy Just This Board" / "Copy Board without Links"
 * swap as the caller (POST /boards/:id/swap_images, boards_controller.rb:1081). The dialog must send the library
 * the server will actually apply, instead of one it will refuse without telling anyone. */
module('Unit | Component | copy-board library by copy decision', function(hooks) {
  setupTest(hooks);

  function dialog(owner, caller, supervisee) {
    var closed = [];
    owner.register('service:modal', Service.extend({
      getSettingsFor() { return null; },
      close(payload) { closed.push(payload); }
    }));
    // No board: runOpening returns early. The supervisee is the selected copy owner. The caller is passed as the
    // component's own appState: the harness has already created service:app-state (tests/helpers/ember_helper.js),
    // so registering a replacement here would be ignored.
    var comp = owner.factoryFor('component:copy-board').create({
      model: { known_supervisees: [] },
      appState: EmberObject.create({ sessionUser: caller, currentUser: caller, label_locale: 'en' })
    });
    comp.set('current_user', supervisee);
    comp.set('board_name', 'Hats');
    return { comp: comp, closed: closed };
  }

  test("a LessonPix supervisee, a caller without LessonPix: full copies keep LessonPix, single-board copies do not", function(assert) {
    var caller = EmberObject.create({ id: '1_1', enabled_protected_sources: [], subscription: {} });
    var kid = EmberObject.create({ id: '1_2', enabled_protected_sources: ['lessonpix'], subscription: {} });
    var d = dialog(this.owner, caller, kid);
    ['links_copy', 'links_copy_as_home', 'keep_links', 'remove_links'].forEach(function(decision) {
      d.comp.set('symbol_library', 'lessonpix');
      d.comp.send('tweakBoard', decision);
    });
    assert.deepEqual(d.closed.map(function(p) { return p.symbol_library; }), ['lessonpix', 'lessonpix', 'original', 'original']);
    d.comp.destroy();
  });

  test('a caller with extras, a supervisee without: PCS is kept only for the single-board copies', function(assert) {
    var caller = EmberObject.create({ id: '1_1', enabled_protected_sources: ['lessonpix', 'pcs', 'symbolstix'], subscription: { extras_enabled: true } });
    var kid = EmberObject.create({ id: '1_2', enabled_protected_sources: [], subscription: {} });
    var d = dialog(this.owner, caller, kid);
    ['links_copy', 'keep_links'].forEach(function(decision) {
      d.comp.set('symbol_library', 'pcs');
      d.comp.send('tweakBoard', decision);
    });
    assert.deepEqual(d.closed.map(function(p) { return p.symbol_library; }), ['original', 'pcs']);
    d.comp.destroy();
  });
});
