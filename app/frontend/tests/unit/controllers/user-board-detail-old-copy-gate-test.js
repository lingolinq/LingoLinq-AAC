import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { settled } from '@ember/test-helpers';
import { setupTest } from '../../helpers';
import modal from 'frontend/utils/modal';
import boardDetailCache from 'frontend/utils/board_detail_cache';
import { refuse_device_copy } from 'frontend/routes/user/board-detail/edit';
import { chainPersistenceAjax, persistenceTarget, stubOnPersistence } from '../../helpers/persistence-stub';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';

/* Review of #1470 (High, 2026-12-07): since boards open from the cache at any age, an edit could start from an old copy
 * and its save (no conflict check on the server) would write over changes made elsewhere. An old memory copy now opens
 * for speaking only, like a device copy (#1213): anything that would write it waits for the latest version. */
module('Unit | Controller | user/board-detail old copy write gate', function(hooks) {
  setupTest(hooks);
  var real_now;
  hooks.beforeEach(function() {
    real_now = Date.now;
    boardDetailCache.clear();
    var target = persistenceTarget();
    var priorGet = (target && typeof target.get === 'function') ? target.get.bind(target) : null;
    stubOnPersistence('get', function(key) { return key === 'online' ? true : (priorGet ? priorGet(key) : undefined); });
    stub(modal, 'warning', function() { });
  });
  hooks.afterEach(function() {
    Date.now = real_now;
    boardDetailCache.clear();
    restoreStubs();
  });

  test('an old memory copy is blocked from writes and the latest version is fetched; a current copy is not', function(assert) {
    var controller = this.owner.lookup('controller:user/board-detail');
    var refreshed = 0;
    stub(controller, '_refresh_device_copy', function() { refreshed += 1; });
    stub(controller, '_close_options_menu', function() { });
    controller.set('served_stale', true);
    assert.true(controller._blocked_on_device_copy(), 'blocked');
    assert.strictEqual(refreshed, 1, 'the latest version is on its way');
    controller.set('served_stale', false);
    assert.false(controller._blocked_on_device_copy(), 'a current copy is not blocked');
  });

  test('the edit page refuses an old memory copy reached directly', function(assert) {
    var controller = this.owner.lookup('controller:user/board-detail');
    stub(controller, '_refresh_device_copy', function() { });
    stub(controller, '_close_options_menu', function() { });
    controller.set('served_stale', true);
    assert.true(refuse_device_copy(controller), 'refused');
  });

  test('the refresh joins the background fetch already on the way, rebuilds from its answer and clears the flag', async function(assert) {
    var controller = this.owner.lookup('controller:user/board-detail');
    var requests = 0;
    var release;
    chainPersistenceAjax(function(url) {
      if (/\/api\/v1\/boards\/me\/board$/.test(url)) {
        requests += 1;
        return new RSVP.Promise(function(resolve) { release = function() { resolve({ board: { id: '1_7', key: 'me/board', name: 'New name', current_revision: 'r2', buttons: [] } }); }; });
      }
      return undefined;
    });
    var built = [];
    stub(controller, '_build_from_raw', function(raw) { built.push(raw); });
    boardDetailCache.set({ id: '1_7', key: 'me/board', name: 'Old name', current_revision: 'r1', buttons: [] });
    Date.now = function() { return real_now() + 31 * 60 * 1000; };
    controller.set('model', EmberObject.create({ key: 'me/board', id: '1_7' }));
    controller.set('served_stale', true);
    boardDetailCache.serve_cached('me/board'); // the background fetch the open started
    controller._refresh_device_copy();
    assert.strictEqual(requests, 1, 'one request: the refresh joined the background fetch');
    release();
    await settled();
    assert.strictEqual((built[0] || {}).name, 'New name', 'rebuilt from the latest version');
    assert.false(controller.get('served_stale'), 'the copy on screen is current now');
  });

  // Adversarial review of units 1-3 (2026-12-07), finding 3: the languages modal is told about an old memory copy too.
  test('the languages modal is told about an old memory copy', function(assert) {
    var opts = [];
    stub(modal, 'open', function(name, options) { opts.push(options); return RSVP.resolve(); });
    var controller = this.owner.lookup('controller:user/board-detail');
    controller.set('model', EmberObject.create({ key: 'me/board' }));
    controller.set('served_stale', true);
    controller.send('switch_languages');
    assert.true(opts[0].device_copy);
  });

  // Finding 6: a reload-key refresh that lands after the page moved to another board leaves that board's mark alone.
  test('a reload-key refresh for another board does not clear the mark on the board now on screen', async function(assert) {
    var release = null;
    chainPersistenceAjax(function(url) {
      if (/\/api\/v1\/boards\/me\/a$/.test(url)) { return new RSVP.Promise(function(resolve) { release = function() { resolve({ board: { id: '1_1', key: 'me/a', buttons: [] } }); }; }); }
      return undefined;
    });
    var controller = this.owner.lookup('controller:user/board-detail');
    stub(controller, '_build_from_raw', function() { });
    controller.set('model', EmberObject.create({ key: 'me/a' }));
    controller._refresh_on_board_reload_key();
    controller.set('model', EmberObject.create({ key: 'me/b' }));
    controller.set('served_stale', true);
    release();
    await new RSVP.Promise(function(resolve) { setTimeout(resolve, 20); });
    assert.true(controller.get('served_stale'), 'me/b is still an old copy');
  });
});
