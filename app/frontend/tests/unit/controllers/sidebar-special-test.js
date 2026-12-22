import { module, test } from 'qunit';
import { guidFor } from '@ember/object/internals';
import { setupTest } from '../../helpers';

module('Unit | Controller | sidebar special', function(hooks) {
  setupTest(hooks);

  test('raw activation resolves a keyless item without confusing matching labels', function(assert) {
    const controller = this.owner.lookup('controller:user/board-detail');
    const first = { special: true, name: 'Help', action: ':say(Help)' };
    const second = { special: true, name: 'Help', action: ':say(I need help.)' };
    const calls = [];
    controller.set('app_state', { sidebar_boards: [first, second] });
    controller.set('_sidebarAppController', () => ({ send: (action, item) => calls.push([action, item]) }));
    controller.set('_maybeCloseInlineSidebarAfterAction', () => {});
    controller.send('sidebar_special', guidFor(second));
    controller.send('sidebar_special', guidFor(second));
    controller.send('sidebar_special', 'stale-id');
    assert.deepEqual(calls, [['special', second], ['special', second]]);
  });
});
