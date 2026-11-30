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
    assert.ok(true, 'left its chains running');
  });

  test("B: runs while A's leftover chains do", async function(assert) {
    await new Promise(function(resolve) { setTimeout(resolve, 400); });
    assert.ok(true, 'waited');
  });

  test('C: the probe charged all three to A', function(assert) {
    const fromA = controlHits.filter(function(h) { return /: A: /.test(h.owner); });
    assert.ok(fromA.some(function(h) { return h.kind === 'sched' && h.delay === 500; }), 'timer -> native promise -> 500 ms timer: ' + JSON.stringify(controlHits));
    assert.ok(fromA.some(function(h) { return h.kind === 'sched' && h.delay === 300; }), 'timer -> RSVP -> 300 ms later: ' + JSON.stringify(controlHits));
    assert.ok(fromA.some(function(h) { return h.kind === 'assert'; }), 'late assertion: ' + JSON.stringify(controlHits));
  });
});
