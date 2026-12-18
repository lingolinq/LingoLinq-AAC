import { module, test } from 'qunit';
import { setupTest } from '../../helpers';
import { basic_try_target } from 'frontend/utils/board_picker_landing';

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
