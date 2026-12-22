import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import { setupTest } from 'frontend/tests/helpers';
import { waitUntil } from '@ember/test-helpers';
import paint_view_switch_overlay from 'frontend/utils/view_switch_overlay';
import boardDetailCache from 'frontend/utils/board_detail_cache';
import { cached_and_current, server_reload_needed } from 'frontend/utils/board_set_entry';

/* Stage C of the board cache work (docs/task-management/2026-12-04_basic-save-board-cache.md).
 * - The overlay a board load paints says "Loading boards" (the one loading message); it used to say "Loading the
 *   modern board layout" on the Basic page too. The Modern/Basic view switch keeps its own wording.
 * - A Basic Speak Mode tap on a board whose cached copy is usable and matches the record skips the per-tap server
 *   reload (routes/user/board-alt/index.js); editing, or any doubt, keeps the reload. */
function fakeRouter() {
  const handlers = [];
  return {
    on(name, fn) { handlers.push(fn); },
    off(name, fn) { const i = handlers.indexOf(fn); if (i >= 0) { handlers.splice(i, 1); } },
    fire() { handlers.slice().forEach((fn) => fn()); }
  };
}
const overlays = () => Array.prototype.slice.call(document.querySelectorAll('#ll-pre-reload-overlay'));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function cleanup(router) {
  router.fire();
  await wait(250);
  overlays().forEach((n) => n.remove());
}

module('Unit | Utility | board load overlay wording', function(hooks) {
  setupTest(hooks);

  test('the overlay shows a subtitle it is given, and its own wording without one', async function(assert) {
    assert.expect(2);
    const r1 = fakeRouter();
    try {
      paint_view_switch_overlay({ routerSvc: r1, subtitle: 'Loading boards' });
      assert.strictEqual(document.querySelector('#ll-pre-reload-overlay .ll-premium-progress__sub').textContent, 'Loading boards');
    } finally { await cleanup(r1); }
    const r2 = fakeRouter();
    try {
      paint_view_switch_overlay({ routerSvc: r2 });
      assert.strictEqual(document.querySelector('#ll-pre-reload-overlay .ll-premium-progress__sub').textContent, 'Loading the modern board layout', 'the view switch keeps its wording');
    } finally { await cleanup(r2); }
  });

  test('a board load that takes long paints "Loading boards"', async function(assert) {
    assert.expect(2);
    const appState = this.owner.lookup('service:app-state');
    const router = fakeRouter();
    try {
      appState._debounceBoardLoadOverlay(router);
      await waitUntil(() => !!document.querySelector('#ll-pre-reload-overlay .ll-premium-progress__sub'), { timeout: 2000 }).catch(() => {});
      const sub = document.querySelector('#ll-pre-reload-overlay .ll-premium-progress__sub');
      assert.ok(sub, 'the overlay painted');
      assert.strictEqual(sub ? sub.textContent : null, 'Loading boards');
    } finally { await cleanup(router); }
  });
});

module('Unit | Utility | board_set_entry cached_and_current', function(hooks) {
  setupTest(hooks);
  hooks.beforeEach(function() { boardDetailCache.clear(); });
  hooks.afterEach(function() { boardDetailCache.clear(); });
  const record = (rev) => EmberObject.create({ key: 'ex/food', current_revision: rev });

  test('Speak Mode with a usable copy of the same revision: no reload needed', function(assert) {
    boardDetailCache.set({ id: '1_2', key: 'ex/food', current_revision: 'f1', buttons: [] });
    assert.true(cached_and_current(boardDetailCache, record('f1'), true));
  });
  test('a different revision, no copy, or not Speak Mode: reload', function(assert) {
    assert.false(cached_and_current(boardDetailCache, record('f1'), true), 'nothing cached');
    boardDetailCache.set({ id: '1_2', key: 'ex/food', current_revision: 'f1', buttons: [] });
    assert.false(cached_and_current(boardDetailCache, record('f2'), true), 'the record differs');
    assert.false(cached_and_current(boardDetailCache, record('f1'), false), 'editing');
    assert.false(cached_and_current(boardDetailCache, EmberObject.create({ key: 'ex/food' }), true), 'no revision on the record');
  });
  test('Basic still reloads from the server when its record is incomplete, even with a matching copy', function(assert) {
    boardDetailCache.set({ id: '1_2', key: 'ex/food', current_revision: 'f1', buttons: [] });
    assert.false(server_reload_needed(boardDetailCache, record('f1'), true, false), 'complete record, matching copy: no reload');
    assert.true(server_reload_needed(boardDetailCache, record('f1'), true, true), 'incomplete record: reload');
    assert.true(server_reload_needed(boardDetailCache, record('f2'), true, false), 'different revision: reload');
  });

  test('an expired copy nobody confirmed is not current, even with the same revision', function(assert) {
    assert.expect(1);
    var real_now = Date.now;
    boardDetailCache.set({ id: '1_2', key: 'ex/food', current_revision: 'f1', buttons: [] });
    Date.now = function() { return real_now() + 6 * 60 * 1000; };
    try {
      assert.false(cached_and_current(boardDetailCache, record('f1'), true), 'reload');
    } finally {
      Date.now = real_now;
    }
  });
});
