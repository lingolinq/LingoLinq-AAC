import RSVP from 'rsvp';
import EmberObject from '@ember/object';
import { module, test } from 'qunit';
import { setupTest } from '../../helpers';
import BoardHierarchy from 'frontend/utils/board_hierarchy';
import LingoLinq from 'frontend/app';

function link(id, extra) {
  return Object.assign({ id: id, key: 'example/b' + id }, extra || {});
}

function button(from, to) {
  return { board_id: from, linked_board_id: to, linked_board_key: 'example/b' + to };
}

function board(id, links, extra) {
  return EmberObject.create(Object.assign({
    id: id,
    key: 'example/b' + id,
    buttons: [],
    linked_boards: links
  }, extra || {}));
}

module('Unit | Utility | board hierarchy picker', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    this.originalStore = LingoLinq.store;
    this.useBoards = function(boards) {
      LingoLinq.store = {
        findRecord: function(type, id) {
          return boards[id] ? RSVP.resolve(boards[id]) : RSVP.reject({ error: 'not found' });
        }
      };
    };
  });

  hooks.afterEach(function() {
    LingoLinq.store = this.originalStore;
  });

  test('a board behind a disabled link is listed only when asked for', async function(assert) {
    this.useBoards({ '1_2': board('1_2', []), '1_3': board('1_3', []) });
    const root = board('1_1', [link('1_2'), link('1_3', { link_disabled: true })]);

    const plain = await BoardHierarchy.load_from_live_links(root, {});
    assert.deepEqual(plain.selected_board_ids(), ['1_1', '1_2']);

    const all = await BoardHierarchy.load_from_live_links(root, { include_disabled_links: true });
    assert.deepEqual(all.selected_board_ids(), ['1_1', '1_2', '1_3']);
  });

  test('a linked board known only from a board list is loaded in full', async function(assert) {
    const listed = board('1_2', [], {
      buttons: undefined,
      reload: function() {
        this.setProperties({ buttons: [], linked_boards: [link('1_3')] });
        return RSVP.resolve(this);
      }
    });
    this.useBoards({ '1_2': listed, '1_3': board('1_3', []) });

    const hierarchy = await BoardHierarchy.load_from_live_links(board('1_1', [link('1_2')]), {});
    assert.deepEqual(hierarchy.selected_board_ids(), ['1_1', '1_2', '1_3']);
    assert.false(hierarchy.get('live_links_incomplete'));
  });

  test('a listed board that cannot be loaded in full marks the links incomplete', async function(assert) {
    const failing = board('1_2', [], {
      buttons: undefined,
      reload: function() { return RSVP.reject({ error: 'failed' }); }
    });
    const still_listed = board('1_3', [], {
      buttons: undefined,
      reload: function() { return RSVP.resolve(this); }
    });
    this.useBoards({ '1_2': failing, '1_3': still_listed });

    const first = await BoardHierarchy.load_from_live_links(board('1_1', [link('1_2')]), {});
    assert.true(first.get('live_links_incomplete'), 'reload rejected');

    const second = await BoardHierarchy.load_from_live_links(board('1_1', [link('1_3')]), {});
    assert.true(second.get('live_links_incomplete'), 'reload still without buttons');
  });

  test('a rebuild after the button set arrives keeps what the person chose', async function(assert) {
    const reload = RSVP.defer();
    const button_set = EmberObject.create({
      buttons: [button('1_1', '1_2'), button('1_2', '1_3'), button('1_1', '1_4')]
    });
    const root = board('1_1', [], {
      downstream_board_ids: ['1_2', '1_3', '1_4', '1_5'],
      load_button_set: function() { return reload.promise; }
    });
    const hierarchy = BoardHierarchy.create({ board: root, button_set: button_set, options: {} });
    assert.true(hierarchy.get('boards_missing'), 'a missing board starts the reload');

    const find = function(id) {
      return hierarchy.get('all_boards').find(function(b) { return b.get('id') === id; });
    };
    find('1_1').set('open', true);
    find('1_2').set('selected', false);
    assert.deepEqual(hierarchy.selected_board_ids(), ['1_1', '1_4']);

    button_set.set('buttons', button_set.get('buttons').concat([button('1_3', '1_5')]));
    reload.resolve(button_set);
    await reload.promise;

    assert.ok(find('1_5'), 'the tree was rebuilt with the missing board');
    assert.deepEqual(hierarchy.selected_board_ids(), ['1_1', '1_4'], 'unticked boards, and a new one under them, stay unticked');
    assert.true(find('1_1').get('open'), 'an opened board stays open');
  });

  test('a rebuild keeps a tick that is not the default', async function(assert) {
    const reload = RSVP.defer();
    const button_set = EmberObject.create({
      buttons: [{ board_id: '1_1', linked_board_id: '1_2', linked_board_key: 'example/keyboard' }]
    });
    const root = board('1_1', [], {
      downstream_board_ids: ['1_2', '1_5'],
      load_button_set: function() { return reload.promise; }
    });
    const hierarchy = BoardHierarchy.create({ board: root, button_set: button_set, options: { prevent_keyboard: true } });
    assert.deepEqual(hierarchy.selected_board_ids(), ['1_1'], 'keyboards start unticked');
    hierarchy.get('all_boards')[1].set('selected', true);

    reload.resolve(button_set);
    await reload.promise;
    assert.deepEqual(hierarchy.selected_board_ids(), ['1_1', '1_2']);
  });

  test('a rebuild keeps a board unticked under a ticked, closed one', async function(assert) {
    const reload = RSVP.defer();
    const button_set = EmberObject.create({
      buttons: [{ board_id: '1_1', linked_board_id: '1_2', linked_board_key: 'example/keyboard' }, button('1_2', '1_3')]
    });
    const root = board('1_1', [], {
      downstream_board_ids: ['1_2', '1_3', '1_5'],
      load_button_set: function() { return reload.promise; }
    });
    const hierarchy = BoardHierarchy.create({ board: root, button_set: button_set, options: { prevent_keyboard: true } });
    const boards = hierarchy.get('all_boards');
    boards[1].set('selected', true);
    boards[2].set('selected', false);
    assert.deepEqual(hierarchy.selected_board_ids(), ['1_1', '1_2']);

    reload.resolve(button_set);
    await reload.promise;
    assert.deepEqual(hierarchy.selected_board_ids(), ['1_1', '1_2']);
  });

  test('a rebuild does not tick a newly found keyboard or the boards only it links to', async function(assert) {
    const reload = RSVP.defer();
    const button_set = EmberObject.create({ buttons: [button('1_1', '1_2'), button('1_2', '1_3')] });
    const root = board('1_1', [], {
      downstream_board_ids: ['1_2', '1_3', '1_7', '1_8'],
      load_button_set: function() { return reload.promise; }
    });
    const hierarchy = BoardHierarchy.create({ board: root, button_set: button_set, options: { prevent_keyboard: true } });

    button_set.set('buttons', [
      { board_id: '1_1', linked_board_id: '1_7', linked_board_key: 'example/keyboard' },
      button('1_7', '1_3'), button('1_7', '1_8'), button('1_1', '1_2'), button('1_2', '1_3')
    ]);
    reload.resolve(button_set);
    await reload.promise;
    assert.deepEqual(hierarchy.selected_board_ids(), ['1_1', '1_2']);
  });

  test('a live links walk told to stop starts no more requests', async function(assert) {
    let stop = false;
    const pending = RSVP.defer();
    const finds = [];
    const reloads = [];
    const listed = board('1_2', [link('1_4')], {
      buttons: undefined,
      reload: function() { reloads.push('1_2'); return RSVP.resolve(this); }
    });
    LingoLinq.store = {
      findRecord: function(type, id) {
        finds.push(id);
        return id === '1_2' ? pending.promise : RSVP.resolve(board(id, [link('1_5')]));
      }
    };
    const walk = BoardHierarchy.load_from_live_links(board('1_1', [link('1_2'), link('1_3')]), {
      should_stop: function() { return stop; }
    });
    stop = true;
    pending.resolve(listed);
    const result = await walk;
    assert.strictEqual(result, null, 'a stopped walk gives no tree');
    assert.deepEqual(reloads, [], 'a listed board is not reloaded once the walk should stop');
    assert.deepEqual(finds, ['1_2', '1_3'], 'the next level is not fetched');
  });

  test('a live links walk with no stop check is unchanged', async function(assert) {
    this.useBoards({ '1_2': board('1_2', []) });
    const hierarchy = await BoardHierarchy.load_from_live_links(board('1_1', [link('1_2')]), {});
    assert.deepEqual(hierarchy.selected_board_ids(), ['1_1', '1_2']);
  });
});
