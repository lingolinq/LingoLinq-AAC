import * as QUnit from 'qunit';
import modal from 'frontend/utils/modal';

/*
 * utils/modal is a module singleton: the dialog it believes is open lives in its own fields and outlives the test that
 * opened it. A test that opens a dialog through utils/modal and does not close it leaves `modal.is_open()` true for
 * every later test, which then refuses whatever checks it first (app-state.open_visual_scene, scanning, the quiet-moment
 * rule). Found 2026-12-29: the big-button module left 'modals/big-button' flagged and the Visual Scenes launch test failed
 * only in full-order runs (task log 2026-12-29_visual-scenes-modal-leak.md). The older reset for this state
 * (ember_helper.js setupModalTestHarness/teardownModalTestHarness) runs from the jasmine shim's hooks, so only for
 * jasmine-style describe/it tests whose module or test name marks them as modal tests; QUnit.module tests got none.
 *
 * This module registers both as global hooks when it is imported; tests/test-helper.js imports it BEFORE the leak check, so:
 * - afterEach: QUnit runs global afterEach hooks after the module's own hooks and owner teardown, in reverse order of
 *   registration (qunit.js hooks() and runTest), so this runs after the leak check's field survey has seen what the test
 *   left. It clears it and logs a `[stale-dialog]` line naming the test that left it.
 * - beforeEach: catches state set between tests by an earlier test's late work (a timer or promise still running after
 *   its cleanup), and runs before the leak check's snapshot, so the survey does not charge the clearing to this test.
 * Only the fields that make utils/modal think a dialog is open or pending are cleared; a stale promise is dropped, not
 * resolved (resolving it would run the earlier test's callbacks now). A field that is already empty is not touched.
 * Production never calls this. tests/unit/helpers/modal-leftovers-test.js pins both registrations and the log line.
 */
const DIALOG_FIELDS = [
  ['last_template', null],
  ['_component_based_template', null],
  ['last_promise', null],
  ['last_any_template', null],
  ['resume_scanning', false]
];

function clear() {
  const cleared = [];
  DIALOG_FIELDS.forEach(([field, empty]) => {
    const value = modal[field];
    if (value) {
      cleared.push(`${field}=${typeof value === 'string' ? value : typeof value}`);
      modal[field] = empty;
    }
  });
  return cleared;
}

function currentName() {
  const current = QUnit.config.current;
  return current ? `${current.module && current.module.name}: ${current.testName}` : '(between tests)';
}

// The global afterEach: clears what the test that just ran left, and names it. Returns the fields cleared.
export function clearLeftoverDialogState() {
  const cleared = clear();
  if (cleared.length) {
    // eslint-disable-next-line no-console
    console.warn(`[stale-dialog] utils/modal dialog state left by: ${currentName()} (${cleared.join(', ')}); cleared`);
  }
  return cleared;
}

// The global beforeEach: clears what an earlier test's late work set after that test's cleanup.
export function clearLeftoverDialogStateBeforeTest() {
  const cleared = clear();
  if (cleared.length) {
    // eslint-disable-next-line no-console
    console.warn(`[stale-dialog] utils/modal dialog state set between tests, cleared before: ${currentName()} (${cleared.join(', ')})`);
  }
  return cleared;
}

QUnit.hooks.beforeEach(clearLeftoverDialogStateBeforeTest);
QUnit.hooks.afterEach(clearLeftoverDialogState);
