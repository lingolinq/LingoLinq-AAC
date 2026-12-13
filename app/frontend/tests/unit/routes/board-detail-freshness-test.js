import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { settled } from '@ember/test-helpers';
import { setupTest } from '../../helpers';
import boardDetailCache from 'frontend/utils/board_detail_cache';
import { persistenceTarget, stubOnPersistence } from '../../helpers/persistence-stub';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';

/* Stage E (docs/task-management/2026-12-12_board-freshness-root-first.md): with a cached copy and an old revisions
 * answer, the Modern board route waits (at most 1 s) for a new answer before serving. A navigation that a newer one
 * replaced during that wait must change nothing: its cache-hit path sets the page's grid source. */
module('Unit | Route | user/board-detail freshness check before serving', function(hooks) {
  setupTest(hooks);
  hooks.beforeEach(function() {
    boardDetailCache.clear();
    var target = persistenceTarget();
    var priorGet = (target && typeof target.get === 'function') ? target.get.bind(target) : null;
    stubOnPersistence('get', function(key) { return key === 'online' ? true : (priorGet ? priorGet(key) : undefined); });
  });
  hooks.afterEach(function() {
    boardDetailCache.clear();
    restoreStubs();
  });

  test('a navigation replaced during the wait does not serve; the newer one does', async function(assert) {
    var route = this.owner.lookup('route:user/board-detail');
    boardDetailCache.set({ id: '1_1', key: 'me/a', current_revision: 'r1', buttons: [] });
    boardDetailCache.set({ id: '1_2', key: 'me/b', current_revision: 'r1', buttons: [] });
    var answer;
    stub(boardDetailCache, 'check_revisions', function() { return new RSVP.Promise(function(resolve) { answer = resolve; }); });
    // Both copies older than the last answer, and that answer older than the gap: the case that waits (F5: a copy
    // fetched after the last answer, or a folder hop, does not wait).
    stub(boardDetailCache, 'revisions_answer_age', function() { return 3 * 60 * 1000; });
    stub(boardDetailCache, 'copy_age', function() { return 5 * 60 * 1000; });
    stub(route, 'modelFor', function() { return EmberObject.create({ user_name: 'me' }); });
    var served = [];
    stub(route, '_model_from_cache_or_server', function(params) { served.push(params.boardname); return RSVP.resolve(null); });
    var first = route.model({ boardname: 'a' });
    var second = route.model({ boardname: 'b' });
    assert.deepEqual(served, [], 'neither serves before the answer');
    answer({ checked: true, dropped: [] });
    await RSVP.all([first, second]);
    await settled();
    assert.deepEqual(served, ['b'], 'only the current navigation serves');
  });
});
