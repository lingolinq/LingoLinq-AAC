import { _backburner } from '@ember/runloop';

// A rendering test boots an app instance in setupContext, and that boot schedules run-loop timers:
// app_state's check_scanning (1 s, app/services/app-state.js check_scanning) which then schedules
// retry_images (1 s), the stashes.flush backstop (1.5 s, app/services/stashes.js flush), flush_db_id's
// backstop (0.5 s) and the domain-settings sync (0.5 s, app/services/app-state.js setup). ember-qunit's
// setupRenderingContext then waits for settled(), which waits those timers out: about 2 s per test.
//
// runBootTimersNow runs them early instead, without changing app code or production timing. It moves
// the EARLIEST pending timer's due time to now, lets backburner run it through its own run loop, yields
// a macrotask so promise work it started can settle, and repeats. Timers already pending run in their
// order, one per step. A timer that one of them schedules is due at (now + its wait) on this compressed
// clock (backburner sets a due time when it schedules), so it can run ahead of an older timer it would
// have followed: retry_images (1 s after check_scanning's callback) now runs before the 1.5 s flush
// backstop, which it used to follow. Those two are independent. Their effects still happen; this
// matters because check_scanning's delayed half resets the shared buttonTracker flags each boot.
//
// Reads backburner's private timer list ([executeAt, id, target, method, args, stack] per timer, sorted
// by executeAt; ember-source dist/packages/backburner.js/index.js). timerList checks that shape (whole
// entries, a numeric due time and id, sorted) and throws if an Ember upgrade changes it, rather than
// writing into the wrong field.
// Unit tests boot an app instance too: the project's setupTest (tests/helpers/index.js) runs this after
// the services are primed; a module on ember-qunit's own setupTest opts in with setupBootTimersEarly.
// Pinned by tests/unit/helpers/boot-timers-test.js.

const TIMERS_OFFSET = 6;
// Only timers due within this window are boot timers worth running now; the longest chain measured is
// check_scanning (1 s) then retry_images (1 s). A timer due later is left alone, as before.
const HORIZON_MS = 2500;
// A bound on steps, so a timer that keeps rescheduling itself cannot loop forever.
const MAX_STEPS = 25;

function timerList() {
  const timers = _backburner._timers;
  const shaped = Array.isArray(timers) && timers.length % TIMERS_OFFSET === 0 &&
    (timers.length === 0 || (typeof timers[0] === 'number' && typeof timers[1] === 'number')) &&
    (timers.length <= TIMERS_OFFSET || timers[0] <= timers[TIMERS_OFFSET]);
  if (!shaped || typeof _backburner._reinstallTimerTimeout !== 'function') {
    throw new Error('tests/helpers/boot-timers.js: backburner internals changed; update runBootTimersNow');
  }
  return timers;
}

const nextMacrotask = () => new Promise((resolve) => setTimeout(resolve, 0));

export async function runBootTimersNow() {
  for (let step = 0; step < MAX_STEPS; step++) {
    const timers = timerList();
    if (timers.length < TIMERS_OFFSET) { return; }
    const now = Date.now();
    if (timers[0] > now + HORIZON_MS) { return; }
    // The list is sorted ascending, so moving its first entry to now keeps it sorted.
    if (timers[0] > now) { timers[0] = now; }
    _backburner._reinstallTimerTimeout();
    await nextMacrotask();
  }
}

// For a module that uses ember-qunit's setupTest directly: call right after it.
export function setupBootTimersEarly(hooks) {
  hooks.beforeEach(function() {
    return runBootTimersNow();
  });
}
