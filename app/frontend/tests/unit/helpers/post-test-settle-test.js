import { module, test } from 'qunit';
import { postTestSettleMs, applyPostTestSettle, postTestSettleTesting, isRetryPath, retryMessage, runWithRetries } from 'frontend/tests/helpers/jasmine';

/*
 * The pause tests/helpers/jasmine.js test_wrap holds after a sync-mode test before its cleanup.
 * - General path (every test whose full name does not contain "persistence-sync"): 100 ms. CI trial
 *   PR #1413 ran the whole suite at 100 ms three times, green; on one run every test made the same number
 *   of assertions as at 500 ms.
 * - persistence-sync's retry path keeps 500 ms for its known cross-test race (issue #589): with no
 *   pause, six of its tests fail with a global "reading 'settings'" error from a previous test's sync.
 * - No pause without sync mode. itAsync tests take no pause on either path.
 * This pins the table, which tests take the retry path (isRetryPath, the one value both call sites pass),
 * and that applyPostTestSettle schedules what it records. The general path's applied value is also checked
 * end to end by "post-test settle wiring" in tests/utils/jasmine_waitsfor-test.js.
 * Task log: docs/task-management/2026-11-29_ember-post-test-pause.md.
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

  test('applyPostTestSettle schedules exactly the pause it records', function(assert) {
    const scheduled = [];
    const timer = (callback, ms) => { scheduled.push(ms); };
    let ran = false;
    applyPostTestSettle({ syncTesting: true, retryPath: false, name: 'a general test' }, () => { ran = true; }, timer);
    assert.deepEqual(scheduled, [100]);
    assert.false(ran, 'the cleanup waits for the timer');
    assert.deepEqual(postTestSettleTesting.last(), { name: 'a general test', retryPath: false, ms: 100 });

    applyPostTestSettle({ syncTesting: true, retryPath: true, name: 'a persistence-sync test' }, () => {}, timer);
    assert.deepEqual(scheduled, [100, 500]);
    assert.deepEqual(postTestSettleTesting.last(), { name: 'a persistence-sync test', retryPath: true, ms: 500 });
  });

  test('applyPostTestSettle runs the cleanup at once, without a timer, when there is no pause', function(assert) {
    let timerUsed = false;
    let ran = false;
    applyPostTestSettle({ syncTesting: false, retryPath: false, name: 'not sync mode' }, () => { ran = true; }, () => { timerUsed = true; });
    assert.true(ran);
    assert.false(timerUsed);
    assert.deepEqual(postTestSettleTesting.last(), { name: 'not sync mode', retryPath: false, ms: 0 });
  });

  test('only tests whose full name contains persistence-sync take the retry path', function(assert) {
    assert.true(isRetryPath('persistence-sync - should sync'));
    assert.true(isRetryPath('persistence-sync boards - should keep a board'));
    assert.false(isRetryPath('persistence - should store a record'));
    assert.false(isRetryPath('app_state - should set the board'));
    assert.false(isRetryPath('post-test settle wiring, general path - turns sync mode on so the harness pauses after this spec'));
  });
});

// The [RETRY] line the retry path logs. scripts/ci-retry-gate.sh fails the Ember job when a discarded failure is
// QUnit's "global failure: ", so the exact strings below are pinned here and used verbatim as fixtures by
// scripts/tests/ci-retry-gate-test.sh: changing the format fails this test, not the gate silently.
module('Unit | Helper | jasmine retry message', function() {
  test('a failed attempt lists every failure it discards', function(assert) {
    assert.strictEqual(
      retryMessage('persistence-sync - should sync', 1, 'failed', [{ result: true, message: 'fine' }, { result: false, message: 'global failure: TypeError: boom' }, { result: false, message: 'expected 1 to equal 2' }]),
      '[RETRY] persistence-sync - should sync :: attempt 1 failed: global failure: TypeError: boom | expected 1 to equal 2'
    );
  });

  test('a hung attempt lists the failures it discards, if any', function(assert) {
    assert.strictEqual(
      retryMessage('persistence-sync - should back off', 2, 'hung', [{ result: false, message: 'global failure: Error: store destroyed' }]),
      '[RETRY] persistence-sync - should back off :: attempt 2 hung, discarding: global failure: Error: store destroyed'
    );
    assert.strictEqual(retryMessage('persistence-sync - should back off', 1, 'hung', []), '[RETRY] persistence-sync - should back off :: attempt 1 hung');
  });
});

// The retry loop itself (tests/helpers/jasmine.js runWithRetries), with both of its [RETRY] call sites, driven with a
// scripted attempt per start(): 'pass', 'fail' (a failed assertion), 'global' (a discarded global failure) or 'hang'.
// Checks the exact lines the CI scripts read, how many attempts ran and what the last one reported.
module('Unit | Helper | jasmine retry loop', function() {
  const PASS = { result: true, message: 'fine' };
  const FAIL = { result: false, message: 'expected 1 to equal 2' };
  const GLOBAL = { result: false, message: 'global failure: TypeError: boom' };
  function run(script) {
    const log = { warned: [], cleanups: 0, starts: 0, finalized: [] };
    let results = [];
    runWithRetries({
      name: 'persistence-sync - should sync',
      maxAttempts: 3,
      start: function(onIdle, onHung) {
        const step = script[log.starts++];
        results = step === 'pass' ? [PASS] : step === 'fail' ? [PASS, FAIL] : (step === 'global' || step === 'hang-global') ? [GLOBAL] : [];
        if (step === 'hang' || step === 'hang-global') { onHung(); } else { onIdle(); }
      },
      cleanup: function() { log.cleanups++; },
      results: function() { return results; },
      finalize: function(hung) { log.finalized.push(hung); },
      warn: function(message) { log.warned.push(message); }
    });
    return log;
  }

  test('a pass on the first attempt logs nothing and reports it', function(assert) {
    const log = run(['pass']);
    assert.deepEqual(log.warned, []);
    assert.strictEqual(log.starts, 1);
    assert.deepEqual(log.finalized, [false]);
  });

  test('a failed attempt is retried, with the failed line listing what it discarded', function(assert) {
    const log = run(['global', 'pass']);
    assert.deepEqual(log.warned, ['[RETRY] persistence-sync - should sync :: attempt 1 failed: global failure: TypeError: boom']);
    assert.strictEqual(log.starts, 2);
    assert.strictEqual(log.cleanups, 2, 'each attempt is cleaned up');
    assert.deepEqual(log.finalized, [false]);
  });

  test('a hung attempt is retried, with the hung line', function(assert) {
    const log = run(['hang', 'pass']);
    assert.deepEqual(log.warned, ['[RETRY] persistence-sync - should sync :: attempt 1 hung']);
    assert.deepEqual(log.finalized, [false]);
  });

  test('a hung attempt that had already recorded a global failure lists it (the retry gate fails CI on it)', function(assert) {
    const log = run(['hang-global', 'pass']);
    assert.deepEqual(log.warned, ['[RETRY] persistence-sync - should sync :: attempt 1 hung, discarding: global failure: TypeError: boom']);
    assert.deepEqual(log.finalized, [false]);
  });

  test('three hung attempts: two retries, then the last is reported as hung', function(assert) {
    const log = run(['hang', 'hang', 'hang']);
    assert.deepEqual(log.warned, [
      '[RETRY] persistence-sync - should sync :: attempt 1 hung',
      '[RETRY] persistence-sync - should sync :: attempt 2 hung'
    ]);
    assert.strictEqual(log.starts, 3);
    assert.deepEqual(log.finalized, [true]);
  });

  test('three failed attempts: two retries, then the last failure is reported, not retried', function(assert) {
    const log = run(['fail', 'global', 'fail']);
    assert.deepEqual(log.warned, [
      '[RETRY] persistence-sync - should sync :: attempt 1 failed: expected 1 to equal 2',
      '[RETRY] persistence-sync - should sync :: attempt 2 failed: global failure: TypeError: boom'
    ]);
    assert.strictEqual(log.starts, 3);
    assert.deepEqual(log.finalized, [false]);
  });
});
