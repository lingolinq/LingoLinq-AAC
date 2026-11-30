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
 * stays with the test that started it. v2 also tags IndexedDB, XHR, FileReader and WebSocket callbacks (on* handlers
 * and listeners), so a chain resumed through an IndexedDB request or an ajax completion keeps its owner.
 * v2 adds: LATE-EFFECT (what leftover work does: storage, IndexedDB and network/ajax calls), LATE-LISTENER (a
 * window/document listener an ended test left attached, when it fires) and STATE-LEFT (localStorage, cookie and
 * window globals at a test's start vs after its teardown). Not covered: IndexedDB contents a test leaves (async to
 * read; writes by leftover work are covered as effects), Ember singleton fields (the leak check covers stubs and
 * destroyed services), postMessage between frames.
 * Output: one `[LATE-WORK-SUMMARY]` JSON line per category at the end of the run, plus `[LATE-WORK-CONTROL]`
 * lines for the positive controls in tests/unit/helpers/late-work-probe-control-test.js.
 */
import * as QUnit from 'qunit';
import RSVP from 'rsvp';
import $ from 'jquery';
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
// The test bundle has no per-module file names (frames read `name@tests.js` / `name@frontend.js`), so the probe's own
// wrappers are dropped by function name. Keys carry no line numbers (they must match across branches); framesAt()
// adds bundle line numbers for the first-seen output (resolve them with that build's frontend.map / tests.map).
const PROBE_FN = /(^|\.)(tagged|watched|<computed>|apply|lwp\w*|noteSchedule|noteEffect|eventSrc|frameList|frames|framesAt|bump)$/;
function frameList() {
  return (new Error().stack || '').split('\n').slice(1, 30)
    .map((l) => {
      // `at name (url:line:col)`, or `at url:line:col` for an anonymous function.
      const m = /at (?:async )?(?:([^ ]+) \()?(?:.*\/)?([^/:( ]+\.js):(\d+)/.exec(l);
      return m ? { fn: m[1] || '(anon)', file: m[2], line: m[3] } : null;
    })
    .filter((f) => f && !(f.file === 'tests.js' && PROBE_FN.test(f.fn)) && !/backburner|vendor\.js/.test(`${f.fn}@${f.file}`))
    .slice(0, 4);
}
function frames() { return frameList().map((f) => `${f.fn}@${f.file}`).join(' < '); }
function framesAt() { return frameList().map((f) => `${f.fn}@${f.file}:${f.line}`).join(' < '); }
// The first time a finding is seen it is printed at once (testem attaches console output to the test that is
// running, and drops what is printed after the last test, so an end-of-run summary alone would be lost).
function bump(map, key, sample, category) {
  const e = map.get(key) || { count: 0, sample };
  e.count++;
  map.set(key, e);
  if (e.count === 1 && category) {
    // eslint-disable-next-line no-console
    console.warn('[LATE-WORK-FIRST] ' + JSON.stringify({ category, key, ...sample, at: framesAt() }));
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


// Diagnostic switch (local bisecting only): `?lwpoff=events,listeners,storage,idb,xhr,fetch,ajax,state` turns parts off.
const LWP_OFF = new Set(((/[?&]lwpoff=([^&]*)/.exec(window.location.search) || [])[1] || '').split(',').filter(Boolean));
// ---- v2: event callbacks (IndexedDB, XHR, FileReader, WebSocket) carry their owner like timers ----
// Persistence continues mostly through IndexedDB request callbacks and ajax completions; v1 did not tag them, so a
// chain resumed through one was charged to whichever test was running. Both on* handlers and listeners are tagged.
const EVENT_CLASSES = ['IDBRequest', 'IDBOpenDBRequest', 'IDBTransaction', 'IDBDatabase', 'XMLHttpRequestEventTarget',
  'XMLHttpRequest', 'FileReader', 'WebSocket'];
const EVENT_CTORS = EVENT_CLASSES.map((c) => window[c]).filter(Boolean);
function eventSrc(kind) { return `${kind} | ${frames()}`; }
EVENT_CLASSES.forEach((cls) => {
  const C = window[cls];
  if (!C || !C.prototype || LWP_OFF.has('events')) { return; }
  Object.getOwnPropertyNames(C.prototype).forEach((prop) => {
    if (!/^on/.test(prop)) { return; }
    const desc = Object.getOwnPropertyDescriptor(C.prototype, prop);
    if (!desc || !desc.set || !desc.configurable) { return; }
    Object.defineProperty(C.prototype, prop, {
      configurable: true,
      enumerable: desc.enumerable,
      get: desc.get,
      set: function lwpSet(fn) { desc.set.call(this, tag(fn, currentOwner(), null, eventSrc(`${cls}.${prop}`))); },
    });
  });
});

// ---- v2: window/document listeners a test leaves attached ----
// Not re-owned (a document listener can be jQuery's single dispatcher, and charging every later click to the test
// that bound it first would swamp the other counts): a run after the owner test ended is counted as a late listener,
// and what it does is recorded as a late effect via `listener`.
let runningListenerLate = null;
const lateListeners = new Map();
function watchListener(fn, owner, src) {
  if (!owner) { return fn; } // registered at boot or between tests: not a test's leftover
  const watched = function() {
    const late = owner !== QUnit.config.current;
    const previous = runningListenerLate;
    if (late) {
      runningListenerLate = owner;
      bump(lateListeners, `${moduleName(owner)} | ${src}`, { owner: name(owner), during: name(QUnit.config.current) }, 'late-listener');
      if (/late-work-probe control/.test(moduleName(owner))) { controlHits.push({ kind: 'listener', owner: name(owner) }); }
    }
    try { return fn.apply(this, arguments); } finally { runningListenerLate = previous; }
  };
  return watched;
}
const listenerMaps = new WeakMap();
const originalAddListener = EventTarget.prototype.addEventListener;
const originalRemoveListener = EventTarget.prototype.removeEventListener;
EventTarget.prototype.addEventListener = function lwpAdd(type, fn, opts) {
  if (typeof fn !== 'function') { return originalAddListener.call(this, type, fn, opts); }
  let map = listenerMaps.get(this);
  if (!map || !map.has(fn)) {
    let wrapped = fn;
    if (LWP_OFF.has('listeners')) { /* off */ } else if (EVENT_CTORS.some((C) => this instanceof C)) {
      wrapped = tag(fn, currentOwner(), null, eventSrc(`${this.constructor.name} ${type} listener`));
    } else if (this === window || this === document) {
      wrapped = watchListener(fn, currentOwner(), `${this === window ? 'window' : 'document'} ${type} | ${frames()}`);
    }
    if (wrapped === fn) { return originalAddListener.call(this, type, fn, opts); }
    if (!map) { map = new Map(); listenerMaps.set(this, map); }
    map.set(fn, wrapped);
  }
  return originalAddListener.call(this, type, map.get(fn), opts);
};
EventTarget.prototype.removeEventListener = function lwpRemove(type, fn, opts) {
  const map = listenerMaps.get(this);
  return originalRemoveListener.call(this, type, (map && map.get(fn)) || fn, opts);
};

// ---- v2: what leftover work DOES (plan step 3: no-op, own dead objects, or live state / I/O in another test) ----
const lateEffects = new Map();
function noteEffect(effect) {
  let owner = null;
  let via = 'tagged';
  if (isLate()) { owner = runningOwner; } else if (runningListenerLate) { owner = runningListenerLate; via = 'listener'; } else { return; }
  const key = `${moduleName(owner)} | ${effect} | via ${via} | ${frames()}`;
  bump(lateEffects, key, { owner: name(owner), during: name(QUnit.config.current), syncOff: syncOff() }, 'late-effect');
  if (/late-work-probe control/.test(moduleName(owner))) { controlHits.push({ kind: 'effect', effect, via, owner: name(owner) }); }
}
function shape(k) { return String(k).replace(/\d+/g, '#').slice(0, 60); }
// The prototype is taken from the real localStorage: the global name `Storage` is not the DOM class here.
const storageProto = Object.getPrototypeOf(window.localStorage);
['setItem', 'removeItem', 'clear'].forEach((m) => {
  const original = storageProto[m];
  if (LWP_OFF.has('storage')) { return; }
  storageProto[m] = function lwpStorage(k) { noteEffect(`storage.${m} ${m === 'clear' ? '' : shape(k)}`); return original.apply(this, arguments); };
});
['put', 'add', 'delete', 'clear'].forEach((m) => {
  const original = IDBObjectStore.prototype[m];
  if (LWP_OFF.has('idb')) { return; }
  IDBObjectStore.prototype[m] = function lwpIdbStore() { noteEffect(`idb.${m} ${this.name}`); return original.apply(this, arguments); };
});
['open', 'deleteDatabase'].forEach((m) => {
  const original = IDBFactory.prototype[m];
  if (LWP_OFF.has('idb')) { return; }
  IDBFactory.prototype[m] = function lwpIdbFactory(dbName) { noteEffect(`idb.${m} ${shape(dbName)}`); return original.apply(this, arguments); };
});
const originalSend = XMLHttpRequest.prototype.send;
if (!LWP_OFF.has('xhr')) XMLHttpRequest.prototype.send = function lwpXhrSend() { noteEffect('xhr.send'); return originalSend.apply(this, arguments); };
const originalFetch = window.fetch;
if (!LWP_OFF.has('fetch')) window.fetch = function lwpFetch(input) { noteEffect('fetch'); return originalFetch.apply(this, arguments); };
// $.ajax is the app's wrapper (utils/extras.js); tests stub $.realAjax under it, so a late call reaches whatever
// stub the running test installed. Re-applied at each test start in case something replaced $.ajax.
// A Proxy, not a wrapper function: the app keeps helpers and state on $.ajax itself (meta_push, metas,
// upload_params_*; utils/extras.js), and a wrapper without them broke persistence-sync. Calls go through the apply
// trap; every property read and write reaches the original.
const ajaxProxies = new WeakSet();
function lwpWrapAjax() {
  if (LWP_OFF.has('ajax') || !$ || typeof $.ajax !== 'function' || ajaxProxies.has($.ajax)) { return; }
  const proxy = new Proxy($.ajax, {
    apply(target, thisArg, args) {
      const first = args[0];
      const opts = (typeof first === 'string' ? args[1] : first) || {};
      const url = typeof first === 'string' ? first : (opts.url || '');
      noteEffect(`ajax ${shape(opts.type || opts.method || 'GET')} ${shape(String(url).split('?')[0])}`);
      return Reflect.apply(target, thisArg, args);
    },
  });
  ajaxProxies.add(proxy);
  $.ajax = proxy;
}

// ---- v2: state a test leaves behind (start of the test vs after its own teardown) ----
const realStorage = window.localStorage;
const stateLeft = new Map();
let stateAtStart = null;
let stateTest = null;
function lwpSnapshot() {
  const ls = new Map();
  try { for (let i = 0; i < realStorage.length; i++) { const k = realStorage.key(i); ls.set(k, realStorage.getItem(k)); } } catch (e) { /* storage unavailable */ }
  return { ls, cookie: document.cookie, globals: new Set(Object.getOwnPropertyNames(window)) };
}
function lwpDiff(before, after, test) {
  const at = (what) => {
    const key = `${moduleName(test)} | ${what}`;
    bump(stateLeft, key, { example: name(test) }, 'state-left');
    if (/late-work-probe control/.test(moduleName(test))) { controlHits.push({ kind: 'state', what, owner: name(test) }); }
  };
  after.ls.forEach((v, k) => {
    if (!before.ls.has(k)) { at(`localStorage added ${shape(k)}`); } else if (before.ls.get(k) !== v) { at(`localStorage changed ${shape(k)}`); }
  });
  before.ls.forEach((v, k) => { if (!after.ls.has(k)) { at(`localStorage removed ${shape(k)}`); } });
  if (before.cookie !== after.cookie) { at('cookie changed'); }
  after.globals.forEach((g) => { if (!before.globals.has(g)) { at(`global added ${g}`); } });
}
QUnit.testStart(function() { lwpWrapAjax(); stateTest = QUnit.config.current; stateAtStart = lwpSnapshot(); });
QUnit.testDone(function() {
  // testDone runs after the test's own hooks and teardown.
  if (stateAtStart && !LWP_OFF.has('state')) { lwpDiff(stateAtStart, lwpSnapshot(), stateTest); }
  stateAtStart = null;
  stateTest = null;
});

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
  out('late-effects', { distinct: lateEffects.size, total: [...lateEffects.values()].reduce((t, v) => t + v.count, 0), top: top(lateEffects, 250) });
  out('late-listeners', { distinct: lateListeners.size, total: [...lateListeners.values()].reduce((t, v) => t + v.count, 0), top: top(lateListeners, 150) });
  out('state-left', { distinct: stateLeft.size, total: [...stateLeft.values()].reduce((t, v) => t + v.count, 0), top: top(stateLeft, 250) });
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
