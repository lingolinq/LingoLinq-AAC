import { module, test } from 'qunit';
import * as QUnit from 'qunit';
import RSVP from 'rsvp';
import { _backburner } from '@ember/runloop';
import { controlHits } from 'frontend/tests/helpers/late-work-probe';

/*
 * TRIAL-ONLY positive controls for tests/helpers/late-work-probe.js (branch traci/test/late-work-probe). Test A
 * leaves three chains running and ends at once; B waits while they run; C asserts the probe charged all three to A.
 * If the probe cannot see a promise-carried chain, C fails, so a clean summary cannot come from a blind probe.
 */
module('late-work-probe control', function() {
  test('A: leaves a timer -> promise -> timer chain, an RSVP -> later chain and a late assertion', function(assert) {
    setTimeout(function() {
      Promise.resolve().then(function() { setTimeout(function() {}, 500); });
    }, 60);
    setTimeout(function() {
      RSVP.resolve().then(function() { _backburner.later(function() {}, 300); });
    }, 80);
    setTimeout(function() {
      const current = QUnit.config.current;
      if (current && current.assert) { current.assert.ok(true, 'a late assertion from test A'); }
    }, 120);
    // v2: timer -> IndexedDB -> timer (and an IndexedDB write by leftover work).
    setTimeout(function() {
      const req = indexedDB.open('lwp-control', 1);
      req.onupgradeneeded = function() { req.result.createObjectStore('s'); };
      req.onsuccess = function() {
        const db = req.result;
        const put = db.transaction('s', 'readwrite').objectStore('s').put('v', 'k');
        put.onsuccess = function() { setTimeout(function() {}, 450); db.close(); };
      };
    }, 60);
    // v2: timer -> XHR (listener) -> timer (and a network call by leftover work).
    setTimeout(function() {
      const xhr = new XMLHttpRequest();
      xhr.addEventListener('load', function() { setTimeout(function() {}, 350); });
      xhr.open('GET', window.location.href);
      xhr.send();
    }, 70);
    // v2: a window listener left attached (B fires it; it writes and removes a localStorage key).
    window.lwpControlListener = function() { localStorage.setItem('lwp-control-listener', '1'); localStorage.removeItem('lwp-control-listener'); };
    window.addEventListener('lwp-control-event', window.lwpControlListener);
    // v2: state left behind (C removes it).
    localStorage.setItem('lwp-control-left', '1');
    window.lwpControlLeft = true;
    assert.ok(true, 'left its chains running');
  });

  test("B: runs while A's leftover chains do", async function(assert) {
    await new Promise(function(resolve) { setTimeout(resolve, 1200); });
    window.dispatchEvent(new CustomEvent('lwp-control-event'));
    assert.ok(true, 'waited');
  });

  test('C: the probe charged all three to A', function(assert) {
    const fromA = controlHits.filter(function(h) { return /: A: /.test(h.owner); });
    assert.ok(fromA.some(function(h) { return h.kind === 'sched' && h.delay === 500; }), 'timer -> native promise -> 500 ms timer: ' + JSON.stringify(controlHits));
    assert.ok(fromA.some(function(h) { return h.kind === 'sched' && h.delay === 300; }), 'timer -> RSVP -> 300 ms later: ' + JSON.stringify(controlHits));
    assert.ok(fromA.some(function(h) { return h.kind === 'assert'; }), 'late assertion: ' + JSON.stringify(controlHits));
    const has = function(pred) { return fromA.some(pred); };
    const all = JSON.stringify(controlHits);
    window.removeEventListener('lwp-control-event', window.lwpControlListener);
    delete window.lwpControlListener;
    delete window.lwpControlLeft;
    localStorage.removeItem('lwp-control-left');
    indexedDB.deleteDatabase('lwp-control');
    assert.ok(has(function(h) { return h.kind === 'sched' && h.delay === 450; }), 'timer -> IndexedDB -> 450 ms timer: ' + all);
    assert.ok(has(function(h) { return h.kind === 'effect' && /^idb\.put s/.test(h.effect) && h.via === 'tagged'; }), 'IndexedDB put by leftover work: ' + all);
    assert.ok(has(function(h) { return h.kind === 'sched' && h.delay === 350; }), 'timer -> XHR load listener -> 350 ms timer: ' + all);
    assert.ok(has(function(h) { return h.kind === 'effect' && h.effect === 'xhr.send' && h.via === 'tagged'; }), 'XHR send by leftover work: ' + all);
    assert.ok(has(function(h) { return h.kind === 'listener'; }), 'window listener left attached fired later: ' + all);
    assert.ok(has(function(h) { return h.kind === 'effect' && /^storage\.setItem lwp-control-listener/.test(h.effect) && h.via === 'listener'; }), 'storage write by a leftover listener: ' + all);
    assert.ok(has(function(h) { return h.kind === 'state' && h.what === 'localStorage added lwp-control-left'; }), 'localStorage left behind: ' + all);
    assert.ok(has(function(h) { return h.kind === 'state' && h.what === 'global added lwpControlLeft'; }), 'global left behind: ' + all);
  });
});
