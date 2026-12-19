import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { settled } from '@ember/test-helpers';
import { setupTest } from '../../helpers';
import boardDetailCache from 'frontend/utils/board_detail_cache';
import { chainPersistenceAjax, persistenceTarget, stubOnPersistence } from '../../helpers/persistence-stub';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';

/* Stage E (docs/task-management/2026-12-12_board-freshness-root-first.md): when the board on screen changed on the
 * server, the Modern page fetches it at once and puts it on screen only when the freshness watcher says the moment is
 * quiet (utils/board_freshness.js). `when_quiet` here is the test's own hand: it holds the step until called. */
module('Unit | Controller | user/board-detail on-screen update', function(hooks) {
  setupTest(hooks);
  var release, requests;
  hooks.beforeEach(function() {
    boardDetailCache.clear();
    requests = 0;
    release = null;
    var target = persistenceTarget();
    var priorGet = (target && typeof target.get === 'function') ? target.get.bind(target) : null;
    stubOnPersistence('get', function(key) { return key === 'online' ? true : (priorGet ? priorGet(key) : undefined); });
    chainPersistenceAjax(function(url) {
      if (/\/api\/v1\/boards\/me\/board$/.test(url)) {
        requests += 1;
        return new RSVP.Promise(function(resolve) { release = function() { resolve({ board: { id: '1_7', key: 'me/board', name: 'New name', current_revision: 'r2', buttons: [] } }); }; });
      }
      return undefined;
    });
  });
  hooks.afterEach(function() {
    boardDetailCache.clear();
    restoreStubs();
  });

  test('the new version is fetched at once and drawn only when the moment is quiet', async function(assert) {
    var controller = this.owner.lookup('controller:user/board-detail');
    var built = [];
    stub(controller, '_build_from_raw', function(raw) { built.push(raw); });
    controller.set('model', EmberObject.create({ key: 'me/board', id: '1_7' }));
    var held = [];
    controller._update_on_screen(function(apply) { held.push(apply); });
    assert.strictEqual(requests, 1, 'fetched at once');
    release();
    await settled();
    assert.strictEqual(held.length, 1, 'the redraw waits for a quiet moment');
    assert.strictEqual(built.length, 0, 'nothing drawn yet');
    held[0]();
    assert.strictEqual((built[0] || {}).name, 'New name', 'drawn from the new version');
    assert.strictEqual((boardDetailCache.peek('me/board') || {}).current_revision, 'r2', 'the cache holds the new version');
  });

  test('an update for a board the page has left is not drawn', async function(assert) {
    var controller = this.owner.lookup('controller:user/board-detail');
    var built = 0;
    stub(controller, '_build_from_raw', function() { built += 1; });
    controller.set('model', EmberObject.create({ key: 'me/board', id: '1_7' }));
    var held = [];
    controller._update_on_screen(function(apply) { held.push(apply); });
    release();
    await settled();
    controller.set('model', EmberObject.create({ key: 'me/other', id: '1_8' }));
    held[0]();
    assert.strictEqual(built, 0, 'the board now on screen is left alone');
  });

  test('one fetch at a time for the board on screen', function(assert) {
    var controller = this.owner.lookup('controller:user/board-detail');
    stub(controller, '_build_from_raw', function() { });
    controller.set('model', EmberObject.create({ key: 'me/board', id: '1_7' }));
    controller._update_on_screen(function() { });
    controller._update_on_screen(function() { });
    assert.strictEqual(requests, 1, 'the second call joins nothing new');
    release();
    return settled();
  });
});
