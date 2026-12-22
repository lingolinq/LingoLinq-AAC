import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { setupTest } from '../../helpers';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';
import LingoLinq from 'frontend/app';
import editManager from 'frontend/utils/edit_manager';
import { copy_or_reuse_as_home } from 'frontend/utils/board-copy';
import { assignStarterBoardAsHome } from 'frontend/utils/assign-vocal-flair-home';

/* THE LIBRARY A HOME-BOARD COPY IS MADE WITH, for a user who connected their own LessonPix account without
 * extras (docs/task-management/2026-12-07_lessonpix-own-account.md). The server swaps to LessonPix for them
 * (Board#swap_images, author = the user the copy is for), but both helpers replaced a LessonPix preference with
 * 'original' because they read only the extras flags. A PCS preference must still fall back. */
module('Unit | Utility | home-board copy library for a LessonPix-only user', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    var t = this.t = { libs: [] };
    this.saved_store = LingoLinq.store;
    LingoLinq.store = this.owner.lookup('service:store');
    this.starter = EmberObject.create({ id: '1_60', key: 'lingolinq/vocal-flair-60' });
    var starter = this.starter;
    stub(editManager, 'copy_board', function(b, decision, u, mp, lib) {
      t.libs.push(lib);
      return RSVP.resolve(EmberObject.create({ id: '1_99', key: 'example/vocal-flair-60_1' }));
    });
    stub(LingoLinq.store, 'findRecord', function(type, key) {
      if (key === 'lingolinq/vocal-flair-60') { return RSVP.resolve(starter); }
      return RSVP.reject({ status: 404 });
    });
  });
  hooks.afterEach(function() {
    restoreStubs();
    LingoLinq.store = this.saved_store;
  });

  function user(preferred) {
    return EmberObject.create({ user_name: 'example', preferences: { preferred_symbols: preferred }, subscription: {},
      enabled_protected_sources: ['lessonpix'], save: function() { return RSVP.resolve(this); } });
  }

  test('copy_or_reuse_as_home copies with LessonPix, and with original for a PCS preference', async function(assert) {
    await copy_or_reuse_as_home(this.starter, user('lessonpix'), null);
    await copy_or_reuse_as_home(this.starter, user('pcs'), null);
    assert.deepEqual(this.t.libs, ['lessonpix', 'original']);
  });

  test('assignStarterBoardAsHome copies with LessonPix, and with original for a PCS preference', async function(assert) {
    await assignStarterBoardAsHome(user('lessonpix'), {});
    await assignStarterBoardAsHome(user('pcs'), {});
    assert.deepEqual(this.t.libs, ['lessonpix', 'original']);
  });
});
