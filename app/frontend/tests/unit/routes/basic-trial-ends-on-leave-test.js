import { module, test } from 'qunit';
import { setupTest } from '../../helpers';
import EmberObject from '@ember/object';
import app_state from 'frontend/utils/app_state';
import { basic_try_target } from 'frontend/utils/board_picker_landing';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';

/* A BASIC TRIAL ENDS WHEN THE BASIC BOARD PAGE IS LEFT (#1032, fifth review). Only the trial bar's own buttons cleared
 * the trial record (components/trial-bar.js#_endTrial), and the record matches any board whose browse history holds the
 * tried board (utils/board_picker_landing.js#basic_try_for). Leaving another way (Exit Boards, the sidebar) kept it, so a
 * later, unrelated board still counted as "in the trial" and lost its "Set as Home". Modern already drops its trial
 * record on any exit from its board page (routes/user/board-detail.js#resetController); Basic now does the same. */
module('Unit | Route | a Basic trial ends when the board page is left', function(hooks) {
  setupTest(hooks);

  hooks.afterEach(function() {
    var appState = this.owner.lookup('service:app-state');
    appState.set('basic_try_home', null);
  });

  test('leaving the Basic board page drops the trial record', function(assert) {
    var appState = this.owner.lookup('service:app-state');
    var route = this.owner.lookup('route:user/board-alt');
    appState.set('basic_try_home', { key: 'lingolinq/vocal-flair-60', user_id: '1_3', user_name: 'test_student' });
    route.deactivate();
    assert.strictEqual(appState.get('basic_try_home'), null, 'no trial record after leaving');
  });

  test('passing through a Basic loading page is not leaving', function(assert) {
    var appState = this.owner.lookup('service:app-state');
    var route = this.owner.lookup('route:user/board-alt');
    var mark = { key: 'lingolinq/vocal-flair-60', user_id: '1_3', user_name: 'test_student' };
    appState.set('basic_try_home', mark);
    route.deactivate({ to: { name: 'user.board-alt_loading' } });
    assert.deepEqual(appState.get('basic_try_home'), mark, 'kept through a slow folder hop');
    route.deactivate({ to: { name: 'index' } });
    assert.strictEqual(appState.get('basic_try_home'), null, 'dropped when going elsewhere');
  });

  test('a board reached after leaving is no longer counted as in the trial', function(assert) {
    var appState = this.owner.lookup('service:app-state');
    var route = this.owner.lookup('route:user/board-alt');
    var trail = [{ key: 'lingolinq/vocal-flair-60' }];
    appState.set('basic_try_home', { key: 'lingolinq/vocal-flair-60', user_id: '1_3', user_name: 'test_student' });
    appState.set('get_history', function() { return trail; });
    appState.set('currentBoardState', { key: 'test_student/my-board' });
    assert.strictEqual(basic_try_target(appState), 'other', 'before leaving: the stale trail still matches (the defect)');
    route.deactivate();
    assert.strictEqual(basic_try_target(appState), null, 'after leaving: not in a trial');
  });
});

/* The board sidebar (and swiping between its boards) opens another root board without leaving the Basic board page,
 * so the route exit above does not run (#1032, sixth review). Opening a root that way leaves the trial too; a folder
 * opened from the tried board keeps it. */
module('Unit | Service | a sidebar jump ends a Basic trial', function(hooks) {
  setupTest(hooks);
  var mark = { key: 'lingolinq/vocal-flair-60', user_id: '1_3', user_name: 'test_student' };
  var saved;

  hooks.beforeEach(function() {
    saved = { controller: app_state.controller, history: app_state.get_history() };
    app_state.controller = EmberObject.create({ send: function() { } });
    stub(app_state, 'transitionToBoardForCurrentUiStyle', function() { });
    app_state.set_history([]);
    app_state.set('currentBoardState', { key: 'lingolinq/vocal-flair-60', id: '1_60' });
    app_state.set('basic_try_home', mark);
  });

  hooks.afterEach(function() {
    restoreStubs();
    app_state.controller = saved.controller;
    app_state.set_history(saved.history || []);
    app_state.set('basic_try_home', null);
  });

  test('a sidebar board ends the trial', function(assert) {
    app_state.jump_to_board({ key: 'test_student/core', id: '1_9', source: 'sidebar' });
    assert.strictEqual(app_state.get('basic_try_home'), null);
  });

  test('swiping to another sidebar board ends the trial', function(assert) {
    app_state.jump_to_board({ key: 'test_student/core', id: '1_9', source: 'swipe' });
    assert.strictEqual(app_state.get('basic_try_home'), null);
  });

  test('a folder opened from the tried board keeps the trial', function(assert) {
    app_state.jump_to_board({ key: 'lingolinq/vocal-flair-60-food', id: '1_61' });
    assert.deepEqual(app_state.get('basic_try_home'), mark);
  });
});
