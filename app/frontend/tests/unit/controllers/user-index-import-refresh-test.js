import { module, test } from 'qunit';
import { setupTest } from 'frontend/tests/helpers';
import { settled } from '@ember/test-helpers';
import EmberObject from '@ember/object';
import boardsPageListCache from 'frontend/utils/boards_page_list_cache';

/* A finished background import bumps `completed` on the board-import-status service, and My Boards requests its list
 * again. The service is looked up from the owner on purpose: reading it as controller.imports would do the connecting
 * read the controller's init has to do. */
module('Unit | Controller | user/index refreshes after an import', function(hooks) {
  setupTest(hooks);

  hooks.afterEach(function() {
    boardsPageListCache.setBoardsPageActive(false);
  });

  async function refreshes(owner, opts) {
    boardsPageListCache.setBoardsPageActive(opts.boards_page);
    const controller = owner.lookup('controller:user/index');
    controller.set('model', EmberObject.create({ id: '9912_1' }));
    let calls = 0;
    controller.update_selected = () => { calls++; }; // replaced after `selected` is settled, so only the import counts
    controller.set('selected', opts.selected);
    await settled();
    calls = 0;
    owner.lookup('service:board-import-status').incrementProperty('completed');
    await settled();
    return calls;
  }

  for (const selected of [null, 'mine', 'private', 'root']) {
    test('on My Boards, tab ' + (selected || 'default') + ': one refresh', async function(assert) {
      assert.strictEqual(await refreshes(this.owner, { boards_page: true, selected }), 1);
    });
  }

  test('a tab the import cannot change, or another page: no refresh', async function(assert) {
    assert.strictEqual(await refreshes(this.owner, { boards_page: true, selected: 'public' }), 0);
    assert.strictEqual(await refreshes(this.owner, { boards_page: false, selected: 'mine' }), 0);
  });
});
