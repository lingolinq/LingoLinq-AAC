import * as QUnit from 'qunit';
import modal from 'frontend/utils/modal';

/*
 * utils/modal is a module singleton: the dialog it believes is open lives in its own fields and outlives the test that
 * opened it. A test that leaves a dialog open makes `modal.is_open()` true for every later test, which then refuses
 * whatever checks it first (app-state.open_visual_scene, scanning, the quiet-moment rule). Found 2026-12-29: the
 * big-button module left 'modals/big-button' open and the Visual Scenes launch test failed only in full-order runs.
 *
 * Finding such a test is the leak check's job, not this module's: its check 4 (tests/helpers/leak-check.js) FAILS the
 * test that leaves a dialog open, or the next test when late work opens one between tests. This module only stops
 * the damage spreading past that failure: after every test it resets the dialog fields, so one red test does not turn
 * every later test that asks `modal.is_open()` red as well. It also resets the fields a correct close leaves behind
 * (`last_any_template`, `resume_scanning`, a settled `last_promise`), so no test starts from another test's history.
 * A stale promise is dropped, not resolved (resolving it would run the earlier test's callbacks now).
 *
 * Registered as a global afterEach when imported. tests/test-helper.js imports it BEFORE the leak check: global
 * afterEach hooks run in reverse order of registration (qunit.js hooks() and runTest), so this reset runs AFTER the
 * check has seen what the test left. There is deliberately no beforeEach reset: it would clear a dialog that late work
 * opened between tests before the check's beforeEach could fail the test for it.
 * Production never calls this. tests/unit/helpers/modal-leftovers-test.js pins the order and what is reset.
 */
const DIALOG_FIELDS = [
  ['last_template', null],
  ['_component_based_template', null],
  ['last_promise', null],
  ['last_any_template', null],
  ['resume_scanning', false]
];

// Returns the fields it reset, for the self-test.
export function resetDialogState() {
  const reset = [];
  DIALOG_FIELDS.forEach(([field, empty]) => {
    const value = modal[field];
    if (value) {
      reset.push(`${field}=${typeof value === 'string' ? value : typeof value}`);
      modal[field] = empty;
    }
  });
  return reset;
}

QUnit.hooks.afterEach(resetDialogState);
