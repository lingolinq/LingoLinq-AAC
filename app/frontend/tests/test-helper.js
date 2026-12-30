import Application from '../app';
import config from '../config/environment';
import * as QUnit from 'qunit';
import { setApplication } from '@ember/test-helpers';
import { setup } from 'qunit-dom';
import { start } from 'ember-qunit';
import { isTesting } from '@ember/debug';
// First of the local imports: CI shard selection must be in place before any test module registers.
import './helpers/apply-parallel-pool';
// Clears utils/modal dialog state a test left (tests/helpers/modal-leftovers.js). It registers its global hooks when
// imported, and is imported BEFORE the leak check on purpose: global afterEach hooks run in reverse order of
// registration, so its afterEach runs after the leak check's field survey has seen what the test left, and its
// beforeEach runs before the survey's snapshot.
import './helpers/modal-leftovers';
// Fails a test that leaves state behind for later tests, or uses state an earlier test left behind.
import './helpers/leak-check';
import { set_owner_gone_listener } from 'frontend/utils/live_service';
import { fetchProbeDelay, timingStrictForRun } from './helpers/fetch-probe';
import { installFetchTracking } from './helpers/fetch-tracking';
import { install_symbol_filters } from 'frontend/utils/symbol_filters';
import { cancelLeftoverSpeakModeWork, cancelLeftoverSpeakModeWorkBeforeTest } from './helpers/speak-mode-leftovers';

QUnit.config.testTimeout = 15000;

// The SVG symbol filters are part of every real page before a test could look (app/utils/symbol_filters.js; the app's
// initializer adds them on its first boot). Added here too, so the test page matches and the leak check's body
// snapshot holds them instead of charging the first test that boots the app.
install_symbol_filters();

// Records which test queued each Ember Data fetch (so setupTest fails only the test that queued one), and
// the opt-in fetch probe `?probeDelay=<ms>` (ember test --query "probeDelay=1500"; used by
// .github/workflows/ember-fetch-probe.yml), which delays every flush so a test that ends without
// awaiting its fetch is always caught. See tests/helpers/fetch-tracking.js.
installFetchTracking(fetchProbeDelay());

// A deferred-work guard (owner_gone in app/utils/live_service.js) skips work whose app was torn down:
// an earlier test scheduled it and did not wait. Skipping keeps it out of the current test, but it
// must not be silent: each skip is logged with the test running when it fired (the Ember shard jobs
// copy these lines into the job summary), and a browser console run ends with a count (testem prints
// console output with the next test result, so output after the last one never appears). A self-test
// that tears an owner down on purpose counts its own skips instead (tests/helpers/owner-gone.js), so
// every line here is real late work. Reported, not failed: when the late work lands
// depends on timing.
const ownerGoneSkips = [];
const harnessOwnerGoneListener = function() {
  const current = QUnit.config.current;
  const name = current ? `${current.module.name}: ${current.testName}` : '(between tests)';
  ownerGoneSkips.push(name);
  // eslint-disable-next-line no-console
  console.warn(`[owner-gone] late work from an earlier test was skipped while running: ${name}`);
};
set_owner_gone_listener(harnessOwnerGoneListener);
// A test that swaps the listener (recordOwnerGoneSkips) must put it back. If it does not, every later
// skip in the run is counted by its recorder or dropped, and the report goes quiet. So after each test
// (global hooks run after the module's own hooks) put the harness listener back, and fail the test
// that left another one installed.
QUnit.hooks.afterEach(function(assert) {
  const installed = set_owner_gone_listener(harnessOwnerGoneListener);
  if (installed !== harnessOwnerGoneListener) {
    assert.pushResult({ result: false, actual: 'another listener', expected: 'the harness [owner-gone] listener', message: 'this test left the owner-gone listener swapped out (restore its recorder in a finally block or afterEach); the harness listener is now back' });
  }
});
// Stops a test's leftover speak-mode work (sync.message re-sends, the fullscreen check): see
// tests/helpers/speak-mode-leftovers.js for what each hook catches and its limits.
QUnit.hooks.beforeEach(cancelLeftoverSpeakModeWorkBeforeTest);
QUnit.hooks.afterEach(cancelLeftoverSpeakModeWork);
QUnit.done(function() {
  // eslint-disable-next-line no-console
  console.warn(`[owner-gone] ${ownerGoneSkips.length} piece(s) of late work skipped after their app was torn down`);
});
// Keep passed-test rows out of the QUnit reporter. With ~3,300 tests the rows reached 65k+
// DOM nodes and every later test slowed with them (per-test floor ~40 ms -> ~1.5 s in CI;
// suite 46.9 -> 20.3 min with this set). Failed tests are still listed.
QUnit.config.hidepassed = true;

// Skip deferred readiness in tests so the app boots immediately instead of waiting
// for IndexedDB/lang/extras (which can hang in headless Chromium on WSL2).
if (isTesting()) {
  window.cough_drop_readiness = true;
}

setApplication(Application.create(config.APP));

setup(QUnit.assert);

// Force-load all test modules before start(). The ember-cli-test-loader's loadTests()
// only discovers ~3 modules due to AMD registration timing (test-helper.js executes
// before the remaining test module factories are appended to requirejs.entries).
// Manually requiring each *-test module ensures they execute and register their tests.
//
// See tests/README-test-loader.md for root cause analysis and potential fixes.
const req = (typeof window !== 'undefined' && window.requirejs) || (typeof self !== 'undefined' && self.requirejs);
if (req && req.entries && typeof req === 'function') {
  const all = Object.keys(req.entries);
  const testMods = all.filter((n) => n.match(/[-_]test$/));
  let loaded = 0;
  let failed = 0;
  const loadFailures = [];
  testMods.forEach(function(mod) {
    try {
      req(mod);
      loaded++;
    } catch (e) {
      failed++;
      loadFailures.push(mod + ': ' + e.message);
      console.warn('[TEST] Failed to load', mod, e.message);
    }
  });
  if (failed > 0) {
    console.warn('[TEST] Pre-loaded', loaded, 'modules,', failed, 'failed');
  }
  // A test module that throws while loading registers none of its tests, so it dropped out of
  // every run while CI stayed green. This always-registered test turns that into a failure that
  // names the module.
  QUnit.module('Test loading', function() {
    QUnit.test('every test module loads', function(assert) {
      assert.deepEqual(loadFailures, [], 'test modules that failed to load (none of their tests ran)');
    });
  });
}

// The run's timing-strict mode (tests/helpers/fetch-probe.js), so CI can prove a strict job really ran strict.
QUnit.on('runStart', function(details) {
  // eslint-disable-next-line no-console
  console.log(`[timing-strict] ${timingStrictForRun() ? 'on' : 'off'}`);
  // Completeness evidence for a full, un-sharded run (ci.yml ember-full-serial), which sets no
  // pool= filter and so never logs the shard's [SHARD] selected/registered line
  // (tests/helpers/apply-parallel-pool.js logs that only when a pool filter is active). `registered`
  // is every test registered; with no filter QUnit runs all of them, so ci.yml can check
  // selected == registered == the run's `# tests` and catch a run that silently ran a subset.
  const registered = QUnit.config.modules.reduce((sum, mod) => sum + mod.tests.length, 0);
  // eslint-disable-next-line no-console
  console.log('[SUITE] selected=' + details.testCounts.total + ' registered=' + registered);
});

// Log summary when run completes (browser console; Testem shows "X tests complete" in terminal)
QUnit.on('runEnd', function(runEnd) {
  const c = runEnd.testCounts;
  if (c.total > 0) {
    console.log('[TEST]', c.passed, 'passed,', c.failed, 'failed,', c.skipped, 'skipped,', c.todo, 'todo |', runEnd.runtime, 'ms');
  }
});

// Explicit imports for new-style QUnit acceptance tests. The requirejs-based
// auto-loader above misses modules due to AMD registration timing on this Ember
// version; importing them here guarantees they're pulled into the bundle and
// their `module()`/`test()` calls fire before `start()` below.
//
// ember/no-test-import-export guards against test files importing each other,
// which double-registers modules. That is not what these are: this is the test
// ENTRY POINT deliberately pulling modules the auto-loader drops, and removing
// any line silently stops that suite running. Disabled for the block, with the
// reason at the site, rather than left as a dozen anonymous baseline rows.
/* eslint-disable ember/no-test-import-export */
import 'frontend/tests/acceptance/board-detail-empty-state-test';
import 'frontend/tests/acceptance/board-lock-test';
import 'frontend/tests/acceptance/lesson_expired_test';
import 'frontend/tests/acceptance/contact-clear-test';
import 'frontend/tests/unit/controllers/board-index-word-prediction-locale-test';
import 'frontend/tests/unit/controllers/copying-board-test';
import 'frontend/tests/unit/controllers/user-board-detail-display-prefs-dirty-test';
import 'frontend/tests/unit/controllers/user-board-detail-cancel-edit-clean-test';
import 'frontend/tests/unit/controllers/user-board-detail-display-prefs-snapshot-test';
import 'frontend/tests/unit/components/copy-board-hierarchy-test';
import 'frontend/tests/unit/controllers/user-board-detail-image-cache-test';
import 'frontend/tests/unit/utils/board-detail-cache-test';
import 'frontend/tests/unit/utils/board-prefetch-planner-test';
import 'frontend/tests/unit/utils/loading-overlay-cache-test';
import 'frontend/tests/unit/utils/persistence-json-payload-cache-test';
import 'frontend/tests/unit/utils/raw-events-test';
import 'frontend/tests/unit/models/board-reload-if-lite-test';
import 'frontend/tests/unit/models/buttonset-cache-fallback-test';
import 'frontend/tests/unit/components/share-board-guard-test';
import 'frontend/tests/unit/utils/special_vocalization-test';
import 'frontend/tests/unit/components/bound-select-search-test';
import 'frontend/tests/unit/components/button-set-action-vocalization-test';
import 'frontend/tests/unit/components/board-icon-pick-behavior-test';
import 'frontend/tests/unit/components/board-density-defaults-test';
import 'frontend/tests/unit/components/boards-layout-toggle-test';
import 'frontend/tests/unit/components/guided-tour-board-picker-arm-test';
import 'frontend/tests/unit/routes/idle-session-logout-test';
import 'frontend/tests/unit/components/view-switcher-availability-test';
import 'frontend/tests/unit/utils/tours-registry-classic-test';
import 'frontend/tests/unit/components/classic-view-observer-kick-test';
import 'frontend/tests/unit/controllers/application-try-new-style-test';
import 'frontend/tests/unit/helpers/break-on-separators-test';
import 'frontend/tests/unit/helpers/letter-stagger-test';
import 'frontend/tests/unit/utils/dashboard-sections-test';
import 'frontend/tests/unit/utils/session-user-wait-test';
import 'frontend/tests/unit/routes/setup-retired-test';
import 'frontend/tests/unit/routes/board-cold-boot-view-test';
import 'frontend/tests/unit/controllers/application-beta-feedback-off-boards-test';
import 'frontend/tests/unit/serializers/board-key-save-test';
import 'frontend/tests/unit/controllers/board-save-by-address-test';
import 'frontend/tests/unit/components/beta-feedback-form-recording-test';
import 'frontend/tests/integration/components/beta-feedback-recording-control-test';
/* eslint-enable ember/no-test-import-export */

// loadTests: false — we already pre-loaded all test modules above
// setupTestIsolationValidation: enable per-module once tests use ember-qunit setupTest
// and drain async work in afterEach. Legacy jasmine db_wait/waitsFor modules fail
// isolation checks today (~600ms false positives). Opt in via ?testIsolation=1 when debugging leaks.
var _enableTestIsolation = false;
if (typeof window !== 'undefined' && window.location && window.location.search) {
  _enableTestIsolation = window.location.search.indexOf('testIsolation=1') >= 0;
}
start({
  loadTests: false,
  setupTestIsolationValidation: _enableTestIsolation,
  testIsolationValidationDelay: 50
});
