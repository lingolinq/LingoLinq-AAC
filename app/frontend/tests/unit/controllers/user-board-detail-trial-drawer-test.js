import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import { setupTest } from '../../helpers';

/* THE BOARD COLLECTION DRAWER AND A TRIAL (decided 2026-11-24): opening another board from the drawer ends the
 * trial, as a sidebar board does. The drawer also lists the board on screen; choosing that one opens nothing,
 * so the trial stays. And the boards a trial reached (board_detail_trial_boards) hold only real boards: the
 * route sets the model, then the owner, then the board name, so in between the two halves name no board. */
module('Unit | Controller | user/board-detail trial drawer', function(hooks) {
  setupTest(hooks);

  var TRIED = { key: 'lingolinq/vocal-flair-40', name: 'Vocal Flair 40', from: 'board_picker', user_id: '1_40', user_name: 'oliver_harris' };
  var FOLDER = 'lingolinq/vocal-flair-40-places_2';

  function page(owner, lock) {
    var calls = [];
    var c = owner.factoryFor('controller:user/board-detail').create();
    show(c, FOLDER); // the trial always starts with a board loaded
    c.set('app_state', EmberObject.create({
      board_detail_try_origin: TRIED,
      board_detail_nav_history: [{ user_name: 'lingolinq', boardname: 'vocal-flair-40' }]
    }));
    c.set('stashes', EmberObject.create({ sticky_board: false }));
    c.set('board_lock_blocks_exit', function() { return !!lock; });
    c.set('router', { transitionTo: function() { calls.push(Array.prototype.slice.call(arguments)); return 'the transition'; } });
    return { c: c, calls: calls };
  }

  // In the order routes/user/board-detail.js#setupController sets them.
  function show(c, key, model) {
    c.set('model', model || EmberObject.create({ key: key }));
    c.set('user', EmberObject.create({ user_name: key.split('/')[0] }));
    c.set('boardname', model ? '' : key.split('/').slice(1).join('/'));
  }

  function marker(t) { return t.c.get('app_state.board_detail_try_origin'); }
  function reached(t) { return t.c.get('app_state.board_detail_trial_boards.boards') || []; }

  ['onSelectBoardFromCollection', 'onSelectBoardFromCollectionEdit'].forEach(function(fn) {
    var route = fn === 'onSelectBoardFromCollection' ? 'user.board-detail' : 'user.board-detail.edit';

    test(fn + ': another board ends the trial', function(assert) {
      var t = page(this.owner);
      assert.strictEqual(t.c.get('try_origin_board'), TRIED, 'in the folder: in the trial');
      assert.strictEqual(t.c[fn]('elena/food'), 'the transition', 'the drawer still gets its transition');
      assert.deepEqual(t.calls, [[route, 'elena', 'food']]);
      assert.strictEqual(marker(t), null, 'the trial is over');
      show(t.c, 'elena/food');
      assert.strictEqual(t.c.get('try_origin_board'), null, 'no bar on the drawer board');
      assert.deepEqual(reached(t), [FOLDER], 'and it is not part of the trial');
    });

    test(fn + ': the board on screen keeps the trial', function(assert) {
      var t = page(this.owner);
      t.c[fn](FOLDER);
      t.c[fn](EmberObject.create({ key: FOLDER }));
      assert.strictEqual(marker(t), TRIED);
    });

    test(fn + ': nothing to open keeps the trial', function(assert) {
      var t = page(this.owner);
      t.c[fn](null);
      t.c[fn]({});
      assert.strictEqual(marker(t), TRIED);
      assert.deepEqual(t.calls, []);
    });
  });

  test('a locked board keeps the trial', function(assert) {
    var t = page(this.owner, true);
    t.c.onSelectBoardFromCollection('elena/food');
    assert.strictEqual(marker(t), TRIED);
    assert.deepEqual(t.calls, []);
  });

  test('a half-changed board is not recorded, the board itself is', function(assert) {
    var t = page(this.owner);
    show(t.c, 'elena/places');
    assert.deepEqual(reached(t), [FOLDER, 'elena/places']);
  });

  test('two owners\' boards of one name are both recorded', function(assert) {
    var t = page(this.owner);
    show(t.c, 'elena/vocal-flair-40-places_2');
    assert.deepEqual(reached(t), [FOLDER, 'elena/vocal-flair-40-places_2']);
  });

  test('a board that failed to load is not recorded', function(assert) {
    var t = page(this.owner);
    show(t.c, 'elena/places', { error: true, boardname: 'elena/places' });
    assert.deepEqual(reached(t), [FOLDER]);
  });
});
