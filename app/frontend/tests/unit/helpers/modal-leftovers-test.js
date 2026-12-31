import * as QUnit from 'qunit';
import { module, test } from 'qunit';
import modal from 'frontend/utils/modal';
import { resetDialogState } from 'frontend/tests/helpers/modal-leftovers';

/*
 * tests/helpers/modal-leftovers.js resets utils/modal dialog state after every test, AFTER the leak check has failed any
 * test that left a dialog open. If the reset ran first, the check would never see the leak; if it ran before tests,
 * it would hide a dialog opened by late work between tests. This pins that order and what the reset clears.
 */
module('Unit | Helper | modal leftovers reset', function() {
  test('the reset is a global afterEach that runs after the leak check, and there is no beforeEach reset', function(assert) {
    const before = QUnit.config.globalHooks.beforeEach || [];
    const after = QUnit.config.globalHooks.afterEach || [];
    // The leak check's afterEach is anonymous; it is the one that runs checkDialog().
    const check = after.findIndex((fn) => /checkDialog\(\)/.test(String(fn)));
    // `--query leakcheck=off` (a local diagnostic mode, never CI) registers no leak-check hooks, so there is no order to pin.
    const leakCheckOff = new URLSearchParams(window.location.search).get('leakcheck') === 'off';
    const mine = after.indexOf(resetDialogState);
    const runsAfterCheck = leakCheckOff || (mine !== -1 && mine < check);
    assert.true(after.includes(resetDialogState), 'registered as a global afterEach');
    assert.strictEqual(check === -1, leakCheckOff, 'the leak check\'s dialog check is registered (unless leakcheck=off)');
    assert.true(runsAfterCheck, 'registered before the leak check, so it runs after it (global afterEach hooks run in reverse)');
    assert.false(before.includes(resetDialogState), 'no beforeEach reset to hide late work from the check');
  });

  test('the reset clears every dialog field that is set, and only those', function(assert) {
    modal._component_based_template = 'modals/big-button';
    modal.last_promise = { resolve() {} };
    modal.last_any_template = 'importing-boards';
    modal.resume_scanning = true;
    const reset = resetDialogState();
    const again = resetDialogState();
    assert.deepEqual(reset, ['_component_based_template=modals/big-button', 'last_promise=object',
      'last_any_template=importing-boards', 'resume_scanning=boolean']);
    assert.deepEqual(again, [], 'nothing left the second time');
    // Fields, not is_open(): is_open() also asks whichever modal service it can find, which a unit test does not own.
    assert.deepEqual([modal.last_template, modal._component_based_template, modal.last_promise, modal.last_any_template,
      modal.resume_scanning].map(Boolean), [false, false, false, false, false], 'every dialog field is empty');
  });
});
