import * as QUnit from 'qunit';
import { module, test } from 'qunit';
import modal from 'frontend/utils/modal';
import { clearLeftoverDialogState, clearLeftoverDialogStateBeforeTest } from 'frontend/tests/helpers/modal-leftovers';

/*
 * tests/helpers/modal-leftovers.js clears utils/modal dialog state after and before every test. Without it, a test that
 * leaves a dialog flagged makes a later test's modal.is_open() true (the 2026-12-29 Visual Scenes failure), and no test
 * notices one hook being dropped until module order lines up again. This pins both registrations, their place ahead of
 * the leak check's hooks (so the field survey still sees what a test left), and what each call clears and logs.
 */
module('Unit | Helper | modal leftovers hooks', function() {
  test('both hooks are registered globally, ahead of the leak check', function(assert) {
    const before = QUnit.config.globalHooks.beforeEach || [];
    const after = QUnit.config.globalHooks.afterEach || [];
    assert.true(before.includes(clearLeftoverDialogStateBeforeTest), 'global beforeEach');
    assert.true(after.includes(clearLeftoverDialogState), 'global afterEach');
    // The leak check's own hooks are anonymous; its afterEach runs the field survey and its beforeEach takes the snapshot.
    const survey = after.findIndex((fn) => /surveyFields\(\)/.test(String(fn)));
    const snapshot = before.findIndex((fn) => /snapshotFields\(\)/.test(String(fn)));
    // `--query leakcheck=off` (a local diagnostic mode, never CI) registers no leak-check hooks, so there is no order to pin.
    const leakCheckOff = new URLSearchParams(window.location.search).get('leakcheck') === 'off';
    const afterRunsLast = leakCheckOff || after.indexOf(clearLeftoverDialogState) < survey;
    const beforeRunsFirst = leakCheckOff || before.indexOf(clearLeftoverDialogStateBeforeTest) < snapshot;
    assert.strictEqual(survey === -1, leakCheckOff, 'the leak check\'s survey afterEach is registered (unless leakcheck=off)');
    assert.strictEqual(snapshot === -1, leakCheckOff, 'the leak check\'s snapshot beforeEach is registered (unless leakcheck=off)');
    assert.true(afterRunsLast, 'afterEach registered before the survey hook, so it runs after it (global afterEach hooks run in reverse)');
    assert.true(beforeRunsFirst, 'beforeEach runs before the survey snapshot');
  });

  test('each call clears only the dialog fields that are set, and logs once naming the test', function(assert) {
    const current = QUnit.config.current;
    const testName = `${current.module.name}: ${current.testName}`;
    const realWarn = console.warn; // eslint-disable-line no-console
    const warned = [];
    console.warn = function(message) { warned.push(String(message)); }; // eslint-disable-line no-console
    let afterCleared, beforeCleared, again;
    try {
      modal._component_based_template = 'modals/big-button';
      modal.last_promise = { resolve() {} };
      afterCleared = clearLeftoverDialogState();
      modal.last_template = 'importing-boards';
      modal.resume_scanning = true;
      beforeCleared = clearLeftoverDialogStateBeforeTest();
      again = clearLeftoverDialogState();
    } finally {
      console.warn = realWarn; // eslint-disable-line no-console
    }
    assert.deepEqual(afterCleared, ['_component_based_template=modals/big-button', 'last_promise=object']);
    assert.deepEqual(beforeCleared, ['last_template=importing-boards', 'resume_scanning=boolean']);
    assert.deepEqual(again, [], 'nothing left the second time');
    // Fields, not is_open(): is_open() also asks whichever modal service it can find, which a unit test does not own.
    assert.deepEqual([modal.last_template, modal._component_based_template, modal.last_promise, modal.resume_scanning],
      [null, null, null, false], 'the fields utils/modal.is_open() and open() read are empty');
    assert.strictEqual(warned.length, 2, 'one line per call that cleared something');
    assert.strictEqual(warned[0], `[stale-dialog] utils/modal dialog state left by: ${testName} (_component_based_template=modals/big-button, last_promise=object); cleared`);
    assert.strictEqual(warned[1], `[stale-dialog] utils/modal dialog state set between tests, cleared before: ${testName} (last_template=importing-boards, resume_scanning=boolean)`);
  });
});
