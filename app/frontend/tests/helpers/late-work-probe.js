/*
 * TRIAL-ONLY MEASUREMENT PROBE (branch traci/test/late-work-probe; never merged). Question: does work a test
 * leaves running reach a later test in ways no detector sees? Three things are measured:
 *  1. LATE-SCHED: leftover work from an earlier test schedules a delay of 50 ms or more while sync mode is off
 *     (LingoLinq.sync_testing false), i.e. it may run with production delays.
 *  2. LATE-ASSERT: leftover work from an earlier test pushes an assertion while a later test runs (it then counts
 *     as the later test's own).
 *  3. PENDING-AT-END: timers an earlier test scheduled that never ran by the end of the run.
 * Ownership: every callback is tagged, when it is registered, with the test whose code registered it: native
 * timers (setTimeout, setInterval, requestAnimationFrame), backburner (later, debounce, throttle, schedule,
 * scheduleOnce) and promise reactions (RSVP and native Promise.prototype.then; catch/finally go through then).
 * While a tagged callback runs, anything it registers inherits that owner, so a chain timer -> promise -> timer
 * stays with the test that started it. An untagged callback (an IndexedDB or XHR event handler) runs with no
 * owner; what it registers is charged to the current test, so a chain resumed only through such a handler can be
 * missed (a false negative, never a false positive).
 * Output: one `[LATE-WORK-SUMMARY]` JSON line per category at the end of the run, plus `[LATE-WORK-CONTROL]`
 * lines for the positive controls in tests/unit/helpers/late-work-probe-control-test.js.
 */
import * as QUnit from 'qunit';
import RSVP from 'rsvp';
import { _backburner } from '@ember/runloop';
import LingoLinq from '../../app';

const THRESHOLD_MS = 50;
const OWNER = Symbol('late-work-owner');
let runningOwner = null;
let runningBeganDuring = null; // the test that was current when the running tagged callback began
let runningLate = null; // { checked, harness } while a tagged callback runs after its owner test ended
const lateSched = new Map();
const lateAssert = new Map();
const lateRunCounts = { syncOff: 0, syncOn: 0 };
// Timer callbacks that ran after their owner test ended, by owner module and the code that scheduled them
// (registration frames, timers only: a stack per promise reaction would be too slow). Compared with a baseline run,
// a source that ran late there and not here is work that no longer runs after its test (item 2).
const lateSources = new Map();
const pending = new Map(); // key -> { owner, what }, for timers of THRESHOLD_MS or more not yet run
export const controlHits = [];

function name(t) { return t ? `${t.module && t.module.name}: ${t.testName}` : '(between tests)'; }
function moduleName(t) { return t ? (t.module && t.module.name) : '(between tests)'; }
// If the current test changed while a tagged callback runs, that callback is the harness moving on (QUnit starts
// the next test from inside a continuation the previous test registered): what it registers after the switch
// belongs to the new test, and nothing it does is leftover work.
// Also harness: a late-running callback that is itself test-helpers / ember-qunit / QUnit code, the
// frame directly inside the probe's `tagged` wrapper. Genuine leftover work is app or test code there; harness frames
// further out (a test's own settled() flushing the run loop) do not count. Checked once per late callback.
function lateHarness() {
  if (!runningLate) { return false; }
  if (!runningLate.checked) {
    const limit = Error.stackTraceLimit;
    Error.stackTraceLimit = 80;
    const lines = (new Error().stack || '').split('\n');
    Error.stackTraceLimit = limit;
    const at = lines.findIndex((l, i) => i > 0 && /^\s*at tagged /.test(l));
    // test-support.js: @ember/test-helpers, ember-qunit; auto-import-tests.js (webpack eval): QUnit itself.
    runningLate.harness = at > 0 && /test-support\.js|auto-import-tests\.js|node_modules\/qunit\//.test(lines[at - 1]);
    runningLate.checked = true;
  }
  return runningLate.harness;
}
function harnessMovedOn() { return runningOwner && (runningBeganDuring !== QUnit.config.current || lateHarness()); }
function currentOwner() { return (runningOwner && !harnessMovedOn()) ? runningOwner : (QUnit.config.current || null); }
function isLate() { return !!(runningOwner && !harnessMovedOn() && runningOwner !== QUnit.config.current); }
function syncOff() { return !(LingoLinq && LingoLinq.sync_testing); }
function frames() {
  return (new Error().stack || '').split('\n').slice(3, 12)
    .map((l) => { const m = /at (?:async )?([^ ]+) \((?:.*\/)?([^/:]+\.js):(\d+)/.exec(l); return m ? `${m[1]}@${m[2]}` : null; })
    .filter((f) => f && !/late-work-probe|backburner|vendor\.js/.test(f)).slice(0, 4).join(' < ');
}
// The first time a finding is seen it is printed at once (testem attaches console output to the test that is
// running, and drops what is printed after the last test, so an end-of-run summary alone would be lost).
function bump(map, key, sample, category) {
  const e = map.get(key) || { count: 0, sample };
  e.count++;
  map.set(key, e);
  if (e.count === 1 && category) {
    // eslint-disable-next-line no-console
    console.warn('[LATE-WORK-FIRST] ' + JSON.stringify({ category, key, ...sample }));
  }
}

// onRun (pending-timer bookkeeping) runs inside the wrapper, so the frame directly inside `tagged` is always the
// callback itself (lateHarness relies on that).
function tag(fn, owner, onRun, src) {
  if (typeof fn !== 'function' || fn[OWNER]) { return fn; }
  const tagged = function() {
    if (onRun) { onRun(); }
    const previous = runningOwner;
    const previousBegan = runningBeganDuring;
    const previousLate = runningLate;
    runningOwner = owner;
    runningBeganDuring = QUnit.config.current;
    runningLate = (owner && owner !== QUnit.config.current) ? { checked: false, harness: false } : null;
    try { return fn.apply(this, arguments); } finally {
      if (runningLate && !runningLate.harness) {
        if (syncOff()) { lateRunCounts.syncOff++; } else { lateRunCounts.syncOn++; }
        if (src !== undefined && !/test-support\.js|auto-import-tests\.js/.test(src)) {
          bump(lateSources, `${moduleName(owner)} | ${src}`, {});
        }
      }
      runningOwner = previous; runningBeganDuring = previousBegan; runningLate = previousLate;
    }
  };
  tagged[OWNER] = owner;
  return tagged;
}

function noteSchedule(kind, delay) {
  if (!isLate() || !syncOff()) { return; }
  if (!(typeof delay === 'number' && delay >= THRESHOLD_MS)) { return; }
  const owner = runningOwner;
  const key = `${moduleName(owner)} | ${kind} ${delay} ms | ${frames()}`;
  bump(lateSched, key, { owner: name(owner), during: name(QUnit.config.current) }, 'late-sched');
  if (owner && /late-work-probe control/.test(moduleName(owner))) { controlHits.push({ kind: 'sched', delay, owner: name(owner) }); }
}

// Native timers.
let nativeSeq = 0;
const nativeIds = new Map();
['setTimeout', 'setInterval'].forEach((fnName) => {
  const original = window[fnName];
  window[fnName] = function(fn, delay, ...rest) {
    if (typeof fn !== 'function') { return original.call(window, fn, delay, ...rest); }
    noteSchedule(fnName, delay);
    const owner = currentOwner();
    const seq = ++nativeSeq;
    const wrapped = tag(fn, owner, () => pending.delete(`n${seq}`), `${fnName} ${delay} ms | ${frames()}`);
    const id = original.call(window, wrapped, delay, ...rest);
    if (fnName === 'setTimeout' && typeof delay === 'number' && delay >= THRESHOLD_MS) { pending.set(`n${seq}`, { owner, what: `${fnName} ${delay} ms | ${frames()}` }); }
    nativeIds.set(id, seq);
    return id;
  };
});
const originalClearTimeout = window.clearTimeout;
window.clearTimeout = function(id) {
  const seq = nativeIds.get(id);
  if (seq) { pending.delete(`n${seq}`); nativeIds.delete(id); }
  return originalClearTimeout.call(window, id);
};
const originalRaf = window.requestAnimationFrame;
window.requestAnimationFrame = function(fn) { return originalRaf.call(window, tag(fn, currentOwner())); };

// Backburner. The method is a function argument, or a (target, 'methodName') pair.
// Returns the index of the (now tagged) callback, or -1.
function tagBackburnerArgs(args, owner, startAt, onRun, src) {
  for (let i = startAt; i < args.length && i < startAt + 2; i++) {
    if (typeof args[i] === 'function') { args[i] = tag(args[i], owner, onRun, src); return i; }
    if (typeof args[i] === 'string' && args[i - 1] && typeof args[i - 1][args[i]] === 'function') {
      // bind adds no stack frame, so the method itself sits directly inside `tagged`.
      args[i] = tag(args[i - 1][args[i]].bind(args[i - 1]), owner, onRun, src);
      return i;
    }
  }
  return -1;
}
['later', 'debounce', 'throttle'].forEach((fnName) => {
  const original = _backburner[fnName];
  _backburner[fnName] = function(...args) {
    const numbers = args.filter((a) => typeof a === 'number');
    const delay = numbers.length ? numbers[numbers.length - 1] : undefined;
    noteSchedule(`backburner.${fnName}`, delay);
    const owner = currentOwner();
    const ref = {};
    tagBackburnerArgs(args, owner, 0, fnName === 'later' ? () => pending.delete(`b${ref.id}`) : null, `backburner.${fnName} ${delay} ms | ${frames()}`);
    const id = original.apply(this, args);
    ref.id = id;
    if (fnName === 'later' && typeof delay === 'number' && delay >= THRESHOLD_MS) { pending.set(`b${id}`, { owner, what: `backburner.${fnName} ${delay} ms | ${frames()}` }); }
    return id;
  };
});
const originalCancel = _backburner.cancel;
_backburner.cancel = function(timer) { if (typeof timer === 'number') { pending.delete(`b${timer}`); } return originalCancel.apply(this, arguments); };
['schedule', 'scheduleOnce'].forEach((fnName) => {
  const original = _backburner[fnName];
  _backburner[fnName] = function(...args) {
    tagBackburnerArgs(args, currentOwner(), 1);
    return original.apply(this, args);
  };
});

// Promise reactions, tagged when registered.
function wrapThen(proto) {
  const original = proto.then;
  proto.then = function(onFulfilled, onRejected, label) {
    const owner = currentOwner();
    return original.call(this, tag(onFulfilled, owner), tag(onRejected, owner), label);
  };
}
wrapThen(RSVP.Promise.prototype);
wrapThen(window.Promise.prototype);

// Assertions.
const originalPush = QUnit.assert.pushResult;
QUnit.assert.pushResult = function(resultInfo) {
  if (isLate()) {
    const key = `${name(runningOwner)} -> during ${name(QUnit.config.current)}`;
    bump(lateAssert, key, { result: !!(resultInfo && resultInfo.result), at: frames() }, 'late-assert');
    if (/late-work-probe control/.test(moduleName(runningOwner))) { controlHits.push({ kind: 'assert', owner: name(runningOwner) }); }
  }
  return originalPush.apply(this, arguments);
};

function top(map, n) {
  return [...map.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, n).map(([key, v]) => ({ key, ...v }));
}
function summary() {
  const pendingByModule = new Map();
  pending.forEach((p) => bump(pendingByModule, `${moduleName(p.owner)} | ${p.what}`, { example: name(p.owner) }));
  const out = (category, data) => {
    // eslint-disable-next-line no-console
    console.warn('[LATE-WORK-SUMMARY] ' + JSON.stringify({ category, ...data }));
  };
  out('late-run', { testsDone, counts: lateRunCounts });
  out('late-run-sources', { distinct: lateSources.size, top: top(lateSources, 250) });
  out('late-sched', { distinct: lateSched.size, total: [...lateSched.values()].reduce((s, v) => s + v.count, 0), top: top(lateSched, 150) });
  out('late-assert', { distinct: lateAssert.size, total: [...lateAssert.values()].reduce((s, v) => s + v.count, 0), top: top(lateAssert, 150) });
  out('pending', { total: pending.size, top: top(pendingByModule, 100) });
  out('controls', { hits: controlHits });
}
// QUnit starts the next test from inside a promise continuation the previous test's code registered, so without
// this the whole next test would inherit the previous owner. A test's start begins new work: it belongs to the new
// test. A genuine leftover chain keeps its tag, because each of its callbacks re-applies it when it runs.
QUnit.testStart(function() { runningOwner = null; runningBeganDuring = null; });
// A cumulative summary every 200 tests; the last one printed is the run's (a few tail tests may be missing).
let testsDone = 0;
QUnit.testDone(function() { testsDone++; if (testsDone % 200 === 0) { summary(); } });
QUnit.done(summary);
// eslint-disable-next-line no-console
console.log('[LATE-WORK-PROBE-ON]');
