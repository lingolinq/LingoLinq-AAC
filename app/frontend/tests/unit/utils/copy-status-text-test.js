import { module, test } from 'qunit';
import { copy_status_text, copy_progress_report } from 'frontend/utils/copy_status_text';

/* WHAT A BOARD COPY IS DOING, IN WORDS (KAN-31). The copy job reports a step and how much is left
 * (app/services/board_set_copier.rb: `copying_boards`, `relinking_boards`, and "copying <key>, N left" /
 * "replacing links to <key>, N left" with a minutes estimate; lib/json_api/progress.rb sends them as
 * sub_status and minutes_estimate). The app passed on only the percent. These turn the rest into a line a
 * person can read, never showing raw board keys. */
module('Unit | Utility | copy status text', function() {
  test('the two named steps', function(assert) {
    assert.strictEqual(copy_status_text({ sub_status: 'copying_boards' }), 'Copying the boards...');
    assert.strictEqual(copy_status_text({ sub_status: 'relinking_boards' }), 'Connecting the copied boards...');
  });

  test('how many are left, without the board key', function(assert) {
    assert.strictEqual(copy_status_text({ sub_status: 'copying example/core-board, 12 left' }), 'Copying the boards: 12 left');
    assert.strictEqual(copy_status_text({ sub_status: 'replacing links to 1_42, 3 left' }), 'Connecting the copied boards: 3 left');
  });

  /* The server's minutes estimate is not a real time: board_set_copier.rb:56 sends (total * 3) + boards left, so it
     never drops below 3 minutes per board in the set (a 40-board copy would say ~160 minutes at the start and still ~120
     at the end). It is not shown. Spec changed in review of #1489, with Traci's approval (2026-12-06). */
  test('the minutes estimate is not shown', function(assert) {
    assert.strictEqual(copy_status_text({ sub_status: 'copying_boards', minutes_estimate: 4 }), 'Copying the boards...');
    assert.strictEqual(copy_status_text({ sub_status: 'copying a/b, 2 left', minutes_estimate: 160 }), 'Copying the boards: 2 left');
    assert.strictEqual(copy_status_text({ minutes_estimate: 2 }), null, 'an estimate alone says nothing');
  });

  test('nothing reported, or a step it does not know: no line', function(assert) {
    assert.strictEqual(copy_status_text(null), null);
    assert.strictEqual(copy_status_text({}), null);
    assert.strictEqual(copy_status_text({ sub_status: 'something_else' }), null);
    assert.strictEqual(copy_status_text({ minutes_estimate: 0 }), null, 'a zero estimate says nothing useful');
  });

  test('copy_progress_report: the percent as a 0-100 figure, plus the detail', function(assert) {
    assert.deepEqual(copy_progress_report({ percent: 0.425, sub_status: 'copying_boards', minutes_estimate: 3 }),
      { percent: 42.5, detail: { sub_status: 'copying_boards', minutes_estimate: 3 } });
    assert.deepEqual(copy_progress_report({}), { percent: null, detail: { sub_status: null, minutes_estimate: null } }, 'unmeasured stays null');
    assert.deepEqual(copy_progress_report(null), { percent: null, detail: { sub_status: null, minutes_estimate: null } });
  });
});
