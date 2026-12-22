import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import Service from '@ember/service';
import { setupTest } from '../../helpers';

/* The app shell gives these Basic pages the left panel (KAN-47; utils/basic_rail_pages.js). */
module('Unit | Controller | application: Basic left panel', function(hooks) {
  setupTest(hooks);

  function appAt(context, route, style, extra) {
    var user = style && EmberObject.create({ user_name: 'fred', preferences: { board_view_style: style } });
    context.owner.unregister('service:app-state');
    context.owner.register('service:app-state', Service.extend(Object.assign({
      current_route: route, currentUser: user, sessionUser: user, effective_view_user: user, speak_mode: false, feature_flags: {}
    }, extra || {})));
    return context.owner.lookup('controller:application');
  }

  ['search', 'goals.index', 'goals.goal', 'trends', 'profile', 'support', 'beta-feedback'].forEach(function(route) {
    test(route + ' has the panel in Basic, named for its dropdown', function(assert) {
      var app = appAt(this, route, 'classic');
      assert.true(app.get('showBasicRail'));
      assert.ok(app.get('basicRailLabel'), 'a name for the dropdown');
    });
  });

  test('not in Modern, which has its own', function(assert) {
    var app = appAt(this, 'search', 'modern');
    assert.false(app.get('showBasicRail'));
    assert.true(app.get('showGlobalChrome'), 'Modern\'s is untouched');
  });

  test('not signed out: these pages are public too', function(assert) {
    assert.false(appAt(this, 'support', null).get('showBasicRail'));
  });

  test('not in speak mode', function(assert) {
    assert.false(appAt(this, 'search', 'classic', { speak_mode: true }).get('showBasicRail'));
  });

  ['create-board', 'create-board-new', 'setup', 'eval.quick', 'redeem', 'user.board-detail.index', 'user.board-alt.index',
   'organizations', 'board-picker', 'user.account', 'index', '', null].forEach(function(route) {
    test('not on ' + route + ': a full-page task, a board, or a page that mounts its own', function(assert) {
      assert.false(appAt(this, route, 'classic').get('showBasicRail'));
    });
  });
});
