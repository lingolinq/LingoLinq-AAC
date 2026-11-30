import { module, test } from 'qunit';
import { postTestSettleMs } from 'frontend/tests/helpers/jasmine';

/*
 * The pause tests/helpers/jasmine.js test_wrap holds after a sync-mode test before its cleanup.
 * - General path (every Jasmine-style module but persistence-sync): 100 ms. CI trial PR #1413 ran the
 *   whole suite at 100 ms three times, green; on one run every test made the same number of assertions
 *   as at 500 ms.
 * - persistence-sync's retry path keeps 500 ms for its known cross-test race (issue #589): with no
 *   pause, six of its tests fail with a global "reading 'settings'" error from a previous test's sync.
 * - No pause without sync mode.
 * This pins the table; tests/utils/jasmine_waitsfor-test.js checks the value each path applies.
 * Task log: docs/task-management/2026-11-30_ember-post-test-pause.md.
 */
module('Unit | Helper | jasmine post-test settle', function() {
  test('a sync-mode test on the general path pauses 100 ms before its cleanup', function(assert) {
    assert.strictEqual(postTestSettleMs({ syncTesting: true, retryPath: false }), 100);
  });

  test('the persistence-sync retry path keeps its 500 ms pause (issue #589)', function(assert) {
    assert.strictEqual(postTestSettleMs({ syncTesting: true, retryPath: true }), 500);
  });

  test('a test outside sync mode does not pause, on either path', function(assert) {
    assert.strictEqual(postTestSettleMs({ syncTesting: false, retryPath: false }), 0);
    assert.strictEqual(postTestSettleMs({ syncTesting: false, retryPath: true }), 0);
  });
});
