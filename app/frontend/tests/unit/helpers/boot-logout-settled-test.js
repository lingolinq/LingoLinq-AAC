import { module, test } from 'qunit';
import { waitUntil } from '@ember/test-helpers';
import { setupTest } from 'frontend/tests/helpers';
import capabilities from 'frontend/utils/capabilities';
import StashesService from 'frontend/services/stashes';

/*
 * An owner boot with no stored login runs session.restore()'s "session lost" path
 * (app/instance-initializers/session.js:21 -> services/session.js:564-600), which calls invalidate().
 * invalidate() clears user_name, access_token and isAuthenticated only after stashes.flush() settles
 * (services/session.js:870-891), and that flush waits on an IndexedDB write (services/stashes.js:198-220).
 * When the write was slow the clear landed in the test body, after the test had set those values
 * (the 1-in-60 CI flake of session-test.js "accepts the answer for the token this tab is sending ...").
 * The harness waits for the boot's logout before the body (tests/helpers/index.js waitForBootLogout).
 *
 * The boot's IndexedDB write is held here for HOLD_MS (below the flush's 1.5 s backstop, services/stashes.js
 * flush), so the race is lost every time instead of one run in 60, and a short fixed pause cannot hide it.
 * Task log: docs/task-management/2026-12-07_session-test-stash-leak.md.
 */
const HOLD_MS = 1000;
const KEYS = ['lingolinqStash-auth_settings', 'lingolinq_just_logged_out'];

// The stashes service writes through a module-level slot (stash_capabilities, services/stashes.js), set only
// by db_connect. These call the service's own methods on the prototype with a stand-in `this`, so no stashes
// instance is created and no earlier test's destroyed one is read.
const proto = StashesService.proto();

// Which object the slot holds now, or null when it is empty (or holds one without dbman, which never writes).
// db_persist writes the stash through the slot when it is set; the write is caught here and never reaches
// IndexedDB, and capabilities.storage_store is put back exactly as it was.
function readStashSlot() {
  const descriptor = Object.getOwnPropertyDescriptor(capabilities, 'storage_store');
  let slot = null;
  Object.defineProperty(capabilities, 'storage_store', {
    configurable: true, writable: true,
    value: function() { slot = this; return Promise.resolve(); }
  });
  try {
    proto.db_persist.call({ isDestroyed: false });
  } finally {
    if (descriptor) {
      Object.defineProperty(capabilities, 'storage_store', descriptor);
    } else {
      delete capabilities.storage_store;
    }
  }
  return slot;
}

// Puts the slot back to `slot`. An empty slot is restored by db_connect(null), which sets it and then throws
// on null.dbman before doing anything else.
function writeStashSlot(slot) {
  try {
    proto.db_connect.call({ isDestroyed: true }, slot);
  } catch (e) {
    if (slot) { throw e; }
  }
}

module('Unit | Helper | boot logout settled', function(hooks) {
  let hold = null;
  let savedKeys = null;
  let savedSlot = null;

  // Registered BEFORE setupTest, so it runs before the app boots.
  hooks.beforeEach(function() {
    hold = { engaged: false, resolved: false };
    // Pin the boot state the race needs: no stored login and no logout-landing flag, so restore() logs out.
    savedKeys = {};
    KEYS.forEach(function(key) {
      savedKeys[key] = window.localStorage.getItem(key);
      window.localStorage.removeItem(key);
    });
    // The hold writes through whatever the slot already holds; when it is empty, through capabilities (what
    // tests/helpers/ember_helper.js setupStashesGeoTestHarness and utils/capabilities.js setup_database pass).
    // The afterEach puts back exactly the previous value, so later tests do not start writing to IndexedDB.
    savedSlot = readStashSlot();
    const base = savedSlot || capabilities;
    const held = Object.create(base);
    held.storage_store = function(opts) {
      const args = arguments;
      if (!opts || opts.id !== 'stash' || hold.engaged) {
        return base.storage_store.apply(base, args);
      }
      hold.engaged = true;
      return new Promise(function(resolve) {
        setTimeout(function() {
          const done = function() { hold.resolved = true; resolve(); };
          base.storage_store.apply(base, args).then(done, done);
        }, HOLD_MS);
      });
    };
    writeStashSlot(held);
  });

  // As the jasmine-style modules boot (tests/helpers/jasmine.js describe). With the default bootTimersEarly, the
  // boot timers run before the body (tests/helpers/boot-timers.js), and one of them, the flush's 1.5 s backstop
  // (services/stashes.js), ends the held flush early, so the logout finishes during setup there.
  setupTest(hooks, { bootTimersEarly: false });

  hooks.afterEach(function() {
    writeStashSlot(savedSlot);
    KEYS.forEach(function(key) {
      if (savedKeys[key] === null) {
        window.localStorage.removeItem(key);
      } else {
        window.localStorage.setItem(key, savedKeys[key]);
      }
    });
  });

  test("the boot's logout has finished before the test body starts", async function(assert) {
    const session = this.owner.lookup('service:session');
    assert.true(hold.engaged, "the boot logged out and its stash write went through the hold");
    // invalidate's clear (services/session.js:887-891) is the only writer of these nulls during this boot.
    assert.strictEqual(session.get('user_name'), null, "the boot's logout had cleared user_name before the body");
    assert.false(session.get('isAuthenticated'), "the boot's logout had cleared isAuthenticated before the body");

    // What the flaky test does: set the signed-in user in the body, then read it back.
    session.set('user_name', 'b_user');
    await waitUntil(function() { return hold.resolved; }, { timeout: HOLD_MS * 10 });
    // The flush's own promise chain (RSVP, run-loop microtasks) runs before the next task.
    await new Promise(function(resolve) { setTimeout(resolve, 0); });
    assert.strictEqual(session.get('user_name'), 'b_user', "the boot's logout did not clear what the test body set");
  });
});
