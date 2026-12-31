import { module, test } from 'qunit';
import { setupTest } from 'frontend/tests/helpers';
import EmberObject from '@ember/object';
import { open_picked_board, after_pick_for_other, mark_basic_try, basic_try_for, clear_basic_try } from 'frontend/utils/board_picker_landing';

/* Requested 2026-09-30: in Basic, "Try this Board" and "Pick this Board" in the board picker open
 * the board on the Basic board page (`board-alt`, through the view-aware `board` route) in normal
 * mode, not on the Modern board page; picking for a communicator opens their new home board rather
 * than their Modern boards list. Modern is unchanged. A "Try" in Basic also leaves a marker naming
 * the board and the user it would be for, which the Basic board page's "Set as Home Board" reads.
 */
module('Unit | Utility | board_picker_landing', function() {
  function router() {
    var calls = [];
    return { calls: calls, transitionTo: function() { calls.push(Array.prototype.slice.call(arguments)); return Promise.resolve(); } };
  }
  function viewer(style) { return EmberObject.create({ preferences: { board_view_style: style } }); }
  function appState() { return { set(k, v) { this[k] = v; }, get(k) { return this[k]; } }; }

  test('Basic opens a picked or tried board through the view-aware board route', function(assert) {
    var r = router();
    open_picked_board(r, 'example/core-60', viewer('classic'));
    assert.deepEqual(r.calls, [['board', 'example/core-60']], 'the board route, which lands Basic on board-alt');
  });

  test('Modern opens it on the Modern board page, as before', function(assert) {
    var r = router();
    open_picked_board(r, 'example/core-60', viewer('modern'));
    assert.deepEqual(r.calls, [['user.board-detail', 'example', 'core-60']], 'board-detail, speak (use) mode');
  });

  test("picking for a communicator: Basic opens their new home board, Modern their boards list", function(assert) {
    var basic = router();
    after_pick_for_other(basic, 'aiden_parker/core-60', 'aiden_parker', viewer('classic'));
    assert.deepEqual(basic.calls, [['board', 'aiden_parker/core-60']], 'Basic: the new home board on board-alt');
    var modern = router();
    after_pick_for_other(modern, 'aiden_parker/core-60', 'aiden_parker', viewer('modern'));
    assert.deepEqual(modern.calls, [['user.boards', 'aiden_parker']], 'Modern without a communicator to model for: their boards list');
  });

  /* KAN-68 (2026-12-30): picking for a communicator in Modern opens their new home board in Speak Mode, modeling
     for them, as the caseload's Model button does (controllers/caseload.js#_enterSpeakModeForSuperviseeId). */
  test('picking for a communicator in Modern opens their new home board, modeling for them', function(assert) {
    var speak = [];
    var s = { set_speak_mode_user: function() { speak.push(Array.prototype.slice.call(arguments)); } };
    var modern = router();
    after_pick_for_other(modern, 'aiden_parker/core-60', 'aiden_parker', viewer('modern'), null, { app_state: s, user_id: '1_7' });
    assert.deepEqual(speak, [['1_7', true, true, 'aiden_parker/core-60']], 'Speak Mode for them, kept as yourself (modeling), on the new key');
    assert.deepEqual(modern.calls, [], 'no boards-list navigation');
    var basic = router();
    after_pick_for_other(basic, 'aiden_parker/core-60', 'aiden_parker', viewer('classic'), null, { app_state: s, user_id: '1_7' });
    assert.deepEqual(basic.calls, [['board', 'aiden_parker/core-60']], 'CONTROL: Basic still opens the board on board-alt');
    assert.strictEqual(speak.length, 1, 'CONTROL: Basic does not enter modeling');
  });

  // With the new board's id, Speak Mode's root keeps it (components/find-button.js reads root_board_state.id).
  test('picking for a communicator in Modern hands over the new board id with its key', function(assert) {
    var speak = [];
    var s = { set_speak_mode_user: function() { speak.push(Array.prototype.slice.call(arguments)); } };
    after_pick_for_other(router(), 'aiden_parker/core-60', 'aiden_parker', viewer('modern'), null, { app_state: s, user_id: '1_7', board_id: '1_60' });
    assert.deepEqual(speak, [['1_7', true, true, { id: '1_60', key: 'aiden_parker/core-60' }]], 'the board as {id, key}');
  });

  test('a Basic try records the board and the user it would be for, readable only on that board', function(assert) {
    var s = appState();
    var aiden = EmberObject.create({ id: '1_7', user_name: 'aiden_parker' });
    mark_basic_try(s, 'public/core-60', aiden);
    assert.deepEqual(basic_try_for(s, 'public/core-60'), { key: 'public/core-60', user_id: '1_7', user_name: 'aiden_parker' }, 'on the tried board');
    assert.strictEqual(basic_try_for(s, 'public/other'), null, 'not on any other board');
    clear_basic_try(s);
    assert.strictEqual(basic_try_for(s, 'public/core-60'), null, 'gone once cleared');
  });

  /* BASIC: A TRIAL LASTS THROUGH THE TRIED BOARD'S FOLDERS (2026-10-13), as Modern's does. A Basic trial browses
     in normal mode, whose trail is app-state's `browse_history` (get_history); the trial covers the tried board
     and any board whose trail contains it. */
  test('basic_try_for: the tried board, and its folders', function(assert) {
    var history = [];
    var appState = EmberObject.create({
      basic_try_home: { key: 'lingolinq/vocal-flair-40', user_id: '1_3' },
      get_history: function() { return history; }
    });
    assert.ok(basic_try_for(appState, 'lingolinq/vocal-flair-40'), 'the tried board');
    assert.notOk(basic_try_for(appState, 'lingolinq/vocal-flair-40-places_2'), 'a folder, before it was reached from the trial');
    history = [{ key: 'lingolinq/vocal-flair-40', id: '1_40' }];
    assert.ok(basic_try_for(appState, 'lingolinq/vocal-flair-40-places_2'), 'a folder reached from it');
    history = [{ key: 'lingolinq/quick-core-60', id: '1_61' }];
    assert.notOk(basic_try_for(appState, 'aiden/core'), 'CONTROL: a board the trial never led to');
  });

  /* Staging P5 (2026-12-13): Speak Mode left by a reload or Back keeps current_mode 'speak' saved on the device, and the
   * Basic board page then opened a tried board in Speak Mode, where the trial bar hides. Basic Try and Pick land in
   * normal mode, so they clear it; Modern leaves the mode to its own board page. */
  function modeState() { return { cleared: 0, clear_mode() { this.cleared++; } }; }

  test('Basic Try and Pick clear a saved Speak Mode before opening the board', function(assert) {
    var s = modeState();
    open_picked_board(router(), 'example/core-60', viewer('classic'), s);
    assert.strictEqual(s.cleared, 1, 'Try or Pick for yourself: normal mode');
    var other = modeState();
    after_pick_for_other(router(), 'aiden_parker/core-60', 'aiden_parker', viewer('classic'), other);
    assert.strictEqual(other.cleared, 1, 'Pick for a communicator: normal mode');
  });

  test('Modern leaves the mode alone, and a caller without app state still lands', function(assert) {
    var s = modeState();
    open_picked_board(router(), 'example/core-60', viewer('modern'), s);
    after_pick_for_other(router(), 'aiden_parker/core-60', 'aiden_parker', viewer('modern'), s);
    assert.strictEqual(s.cleared, 0, 'Modern: unchanged');
    var r = router();
    open_picked_board(r, 'example/core-60', viewer('classic'));
    assert.deepEqual(r.calls, [['board', 'example/core-60']], 'no app state: the same landing as before');
  });
});

/* The same P5 landing against the real app-state service, so the clear is the service's own (stashes current_mode). */
module('Unit | Utility | board_picker_landing | real app state', function(hooks) {
  setupTest(hooks);

  test('a Basic Try clears a saved Speak Mode on the real service', function(assert) {
    assert.expect(1);
    var appState = this.owner.lookup('service:app-state');
    var stashes = this.owner.lookup('service:stashes');
    var prior = stashes.get('current_mode');
    stashes.persist('current_mode', 'speak');
    try {
      var r = { transitionTo: function() { return Promise.resolve(); } };
      open_picked_board(r, 'example/core-60', EmberObject.create({ preferences: { board_view_style: 'classic' } }), appState);
      assert.strictEqual(stashes.get('current_mode'), 'default', 'normal mode, so the trial bar can show');
    } finally {
      stashes.persist('current_mode', prior || 'default');
    }
  });
});
