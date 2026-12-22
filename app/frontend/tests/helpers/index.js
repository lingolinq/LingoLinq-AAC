import {
  setupApplicationTest as upstreamSetupApplicationTest,
  setupTest as upstreamSetupTest,
} from 'ember-qunit';
import { setupRenderingContext } from '@ember/test-helpers';
import { runBootTimersNow } from './boot-timers';
import { primeAllServices } from './persistence-stub';
import QUnit from 'qunit';
import { fetchProbeDelay, timingStrict } from './fetch-probe';
import { queuedOnlyByOtherTests } from './fetch-tracking';

// This file exists to provide wrappers around ember-qunit's / ember-mocha's
// test setup functions. This way, you can easily extend the setup that is
// needed per test type.

function setupApplicationTest(hooks, options) {
  upstreamSetupApplicationTest(hooks, options);

  // Additional setup for application tests can be done here.
  //
  // For example, if you need an authenticated session for each
  // application test, you could do:
  //
  // hooks.beforeEach(async function () {
  //   await authenticateSession(); // ember-simple-auth
  // });
  //
  // This is also a good place to call test setup functions coming
  // from other addons:
  //
  // setupIntl(hooks); // ember-intl
  // setupMirage(hooks); // ember-cli-mirage
}

// ember-qunit's setupRenderingTest is setupTest followed by a beforeEach returning
// setupRenderingContext(this) (node_modules/ember-qunit/dist/index.js). It is composed here so the
// boot timers can run early between the two: see tests/helpers/boot-timers.js.
function setupRenderingTest(hooks, options) {
  upstreamSetupTest(hooks, options);
  hooks.beforeEach(function() {
    return waitForBootLogout(this.owner);
  });
  hooks.beforeEach(function() {
    return runBootTimersNow();
  });
  hooks.beforeEach(function() {
    return setupRenderingContext(this);
  });
}

// Ember Data queues a fetch and sends it a tick later (FetchManager.scheduleFetch flushes from a
// setTimeout(0)). If the store is destroyed in teardown before that flush runs, the flush hits the
// destroyed store ("Attempted to call store.adapterFor(), but the store instance has already been
// destroyed") and QUnit charges that global failure to whichever test is running. So before the
// owner is torn down, wait (bounded) until no fetch is still queued. Reads Ember Data's private
// _fetchManager._pendingFetch: test-only. Returns true when a fetch was still queued at entry.
//
// What this sees: whatever is still queued when this hook starts. After a SYNCHRONOUS plain QUnit test
// that is any fetch it did not wait for (QUnit goes from the test body to its hooks in a microtask,
// before the setTimeout(0) flush), unless an async afterEach of its module runs first (hooks registered
// after setupTest run before this one, and an async hook lets the flush happen). After an async test or a jasmine-style it() (which ends through
// assert.async, then a setTimeout), a fetch queued during the body is normally flushed already, so
// only a fetch queued after the test signalled it was done is seen. It therefore does not find every
// test that skips waiting; the opt-in fetch probe does (`?probeDelay=`, tests/test-helper.js; it found
// and fixed 9, commit 7b0848298). setupTest fails the test on a hit in a timing-strict run (owner
// decision, PR #1118; tests/helpers/fetch-probe.js timingStrict) and reports it otherwise; the wait
// still runs first, so the late flush does not reach a destroyed store in the next test.
// The owner's store's FetchManager, or null when there is no live store.
function storeFetchManager(owner) {
  if (!owner || owner.isDestroyed || owner.isDestroying) { return null; }
  let store;
  try { store = owner.lookup('service:store'); } catch (e) { return null; }
  return (store && !store.isDestroyed && store._fetchManager) || null;
}

export async function waitForQueuedStoreFetches(owner, maxWaitMs = 500) {
  const fetchManager = storeFetchManager(owner);
  if (!fetchManager) { return false; }
  const pending = () => fetchManager && fetchManager._pendingFetch && fetchManager._pendingFetch.size > 0;
  const wasPending = !!pending();
  const deadline = Date.now() + maxWaitMs;
  while (pending() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return wasPending;
}

// Tests that ended with an Ember Data fetch still queued: setupTest logs each one here during its own
// test (and fails it in a timing-strict run), so testem prints the line with that test's result and the Ember shard jobs
// copy it into the job summary (.github/workflows/ci.yml). The QUnit.done list is only visible in a
// browser console run: testem prints console output with the next test result, and after the last one
// there is none.
export const queuedFetchReport = [];
let queuedFetchSummaryRegistered = false;
function recordQueuedFetch(lateWork) {
  const current = QUnit.config.current;
  const name = current ? `${current.module.name}: ${current.testName}` : '(unknown test)';
  queuedFetchReport.push(name);
  // eslint-disable-next-line no-console
  console.warn(lateWork
    ? `[queued-fetch] late work from an earlier test left an Ember Data fetch queued while running: ${name}`
    : `[queued-fetch] test ended with an Ember Data fetch still queued (await it): ${name}`);
  if (!queuedFetchSummaryRegistered) {
    queuedFetchSummaryRegistered = true;
    QUnit.done(function() {
      // eslint-disable-next-line no-console
      console.warn(`[queued-fetch] ${queuedFetchReport.length} test(s) ended with a queued fetch:\n  ${queuedFetchReport.join('\n  ')}`);
    });
  }
}

// An app boot with no stored login logs out (the "session lost" path of restore() in app/services/session.js),
// and that logout clears user_name, access_token and isAuthenticated only after stashes.flush() settles, which
// can be after the test body has set them (a real IndexedDB write; tests/unit/helpers/boot-logout-settled-test.js).
// Wait for it after the boot and before the body. A rejection fails the test: unawaited, RSVP reports the same
// rejection as a global failure.
export async function waitForBootLogout(owner) {
  if (!owner || owner.isDestroyed || owner.isDestroying) {
    return;
  }
  const session = owner.lookup('service:session');
  const pending = session && session.restore_logout;
  if (pending && typeof pending.then === 'function') {
    await pending;
  }
}

function setupTest(hooks, options) {
  // bootTimersEarly is this wrapper's own option (default true), not ember-qunit's.
  const { bootTimersEarly = true, ...upstreamOptions } = options || {};
  // Booted app + stubbed persistence leave orphan RSVP/runLater work that
  // never settles; ember-qunit's afterEach settled() then hangs ~60s.
  upstreamSetupTest(hooks, { waitForSettled: false, ...upstreamOptions });

  hooks.beforeEach(function() {
    if (this.owner) {
      primeAllServices(this.owner);
    }
  });
  hooks.beforeEach(function() {
    return waitForBootLogout(this.owner);
  });
  // After priming, so this test's boot work hits the primed services (it used to fire during the body,
  // or not at all when the test ended first).
  // Jasmine-style modules opt out (tests/helpers/jasmine.js describe): they rarely wait for settled(), so
  // running the timers cost each about 90 ms and saved nothing (CI trial #1438 at 0b940b65d: +2.2 min on main).
  if (bootTimersEarly) {
    hooks.beforeEach(function() {
      return runBootTimersNow();
    });
  }

  // Registered after ember-qunit's teardown hook, so it runs BEFORE it (QUnit runs afterEach hooks
  // in reverse order of registration).
  hooks.afterEach(async function(assert) {
    // Read before the wait (the flush clears it): a fetch queued while no test, or another test, was
    // current (between tests) is never this test's. One queued DURING this test may still be an earlier
    // test's late callback; the harness cannot tell, so outside a timing-strict run a hit is reported, not
    // failed (tests/helpers/fetch-probe.js timingStrict). A test can set QUnit.config.current.timingStrict
    // (true/false) to force either mode; the harness self-tests do.
    const current = QUnit.config.current;
    const lateWork = queuedOnlyByOtherTests(storeFetchManager(this.owner), current && current.testId);
    const strict = timingStrict();
    // Under the opt-in fetch probe every flush is delayed, so wait past that delay too: the flush must
    // still run before teardown (the hit is decided at entry either way).
    if (await waitForQueuedStoreFetches(this.owner, 500 + fetchProbeDelay())) {
      recordQueuedFetch(lateWork);
      if (!lateWork && strict) {
        assert.pushResult({ result: false, actual: 'an Ember Data fetch still queued', expected: 'no fetch queued at teardown', message: 'an Ember Data fetch was still queued when this test ended: await it (or the state it sets) before the test ends. Reproduce deterministically with `ember test --query "probeDelay=1500" --filter <module>` (tests/test-helper.js)' });
      }
    }
  });
}

export { setupApplicationTest, setupRenderingTest, setupTest };
export {
  persistenceTarget,
  primePersistenceService,
  stubPersistence,
  stubPersistenceAjax,
  stubPersistenceGet
} from './persistence-stub';
