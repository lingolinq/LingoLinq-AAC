import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import Service from '@ember/service';
import { setupTest } from '../../helpers';

/* "TRY ANOTHER" FOR A COMMUNICATOR COMES BACK TO THE PICKER, NOT TO ITS OPTIONS DIALOG (measured live 2026-11-23:
 * "Choose Oliver Harris's home board", with one-tap Quick Assign, opened again over the restored picker). Every
 * other entry still offers the dialog. */
module('Unit | Route | board-picker return options', function(hooks) {
  setupTest(hooks);

  var ELENA = EmberObject.create({ id: 'self', global_id: '1_25', user_name: 'elena_rodriguez_slp' });

  function enter(route, userId) {
    var c = EmberObject.create({ user_id: userId, _options_dismissed: true, _resolve_setup_user: function() {} });
    route.setupController(c);
    return c.get('_options_dismissed');
  }
  function setup(context, seenFor) {
    context.owner.unregister('service:app-state');
    context.owner.register('service:app-state', Service.extend({ board_picker_options_seen_for: seenFor }));
    return context.owner.lookup('route:board-picker');
  }

  test('back from a trial for that person: dismissed, once', function(assert) {
    var route = setup(this, '1_40');
    assert.true(enter(route, '1_40'), 'the dialog stays dismissed');
    assert.false(enter(route, '1_40'), 'the next visit offers it again');
  });

  test('another person\'s picker offers it, and the return is used up', function(assert) {
    var route = setup(this, '1_40');
    assert.false(enter(route, '1_41'));
    assert.false(enter(route, '1_40'));
  });

  test('CONTROL: a plain visit offers it', function(assert) {
    var route = setup(this, null);
    assert.false(enter(route, '1_40'));
    assert.false(enter(route, null));
  });

  // BOTH EXITS SAY WHO THE PICKER IS FOR.
  function exits(context, userId, stale) {
    var state = { currentUser: ELENA, sessionUser: ELENA, effective_view_user: ELENA, speak_mode: false, edit_mode: false, board_picker_options_seen_for: stale };
    var marker = { key: 'lingolinq/core-60', user_id: userId, user_name: 'someone', from: 'board_picker' };

    context.owner.unregister('service:app-state');
    context.owner.register('service:app-state', Service.extend(state, { currentBoardState: { key: 'lingolinq/core-60' }, basic_try_home: marker }));
    context.owner.unregister('service:router');
    context.owner.register('service:router', Service.extend({ transitionTo: function() {} }));
    var bar = context.owner.factoryFor('component:trial-bar').create({ board: EmberObject.create({ key: 'lingolinq/core-60' }), view: 'basic' });
    bar.exit();

    var c = context.owner.factoryFor('controller:user/board-detail').create();
    c.set('app_state', EmberObject.create(state, { board_detail_try_origin: marker }));
    c.set('stashes', EmberObject.create({ sticky_board: false }));
    c.set('router', { transitionTo: function() {} });
    c.send('try_back_to_picker');
    return { basic: context.owner.lookup('service:app-state').get('board_picker_options_seen_for'), modern: c.get('app_state.board_picker_options_seen_for') };
  }

  test('both exits: a trial for a communicator', function(assert) {
    assert.deepEqual(exits(this, '1_40', null), { basic: '1_40', modern: '1_40' });
  });

  test('both exits: a trial for yourself clears an unused return', function(assert) {
    assert.deepEqual(exits(this, '1_25', '1_40'), { basic: null, modern: null });
  });
});
