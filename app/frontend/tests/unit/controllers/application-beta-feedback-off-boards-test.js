import { module, test } from 'qunit';
import Service from '@ember/service';
import { setupTest } from '../../helpers';

/* The bottom-centre "Beta feedback" tab and its drawer (templates/application.hbs) are
 * wrapped in `{{#unless this.hide_beta_feedback_on_boards}}`. A floating pill over a
 * communication board covers buttons, so it must never render on the Modern
 * (board-detail) or Basic (board-alt) board pages, in speak OR edit mode. Edit and speak
 * mode on board-alt share one route, so the route alone has to decide it.
 */
module('Unit | Controller | application beta feedback off the board pages', function(hooks) {
  setupTest(hooks);

  function controllerOn(context, route, state) {
    context.owner.unregister('service:app-state');
    context.owner.register('service:app-state', Service.extend(Object.assign({
      current_route: route,
      speak_mode: false,
      edit_mode: false,
      currentBoardState: null
    }, state || {})));
    return context.owner.lookup('controller:application');
  }

  [
    ['Modern board, speak mode', 'user.board-detail.index', { speak_mode: true }],
    ['Modern board, edit mode', 'user.board-detail.edit', { edit_mode: true }],
    ['Basic board, speak mode', 'user.board-alt.index', { speak_mode: true }],
    ['Basic board, edit mode', 'user.board-alt.index', { edit_mode: true }],
    ['Basic board, neither mode', 'user.board-alt.index', {}]
  ].forEach(function([label, route, state]) {
    test(`hidden on the ${label}`, function(assert) {
      assert.true(controllerOn(this, route, state).get('hide_beta_feedback_on_boards'));
    });
  });

  [
    ['home dashboard', 'home'],
    ['user boards list', 'user.index']
  ].forEach(function([label, route]) {
    test(`not hidden by this rule on the ${label}`, function(assert) {
      assert.false(controllerOn(this, route).get('hide_beta_feedback_on_boards'));
    });
  });
});
