import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import { setupTest } from '../../helpers';

/* #1480: the board controller publishes the toolbar's wrap on :root (`--speak-bar-extra`), which the
 * generic `#within_ember #content` padding also reads. The controller outlives the route, so leaving the
 * Basic board has to clear it or every later page keeps the extra padding. */
module('Unit | Route | user/board-alt/index header reset', function(hooks) {
  setupTest(hooks);

  test('leaving the Basic board clears the header measurement', function(assert) {
    var route = this.owner.lookup('route:user/board-alt/index');
    var cleared = 0;
    route.resetController({ reset_header_measurement: function() { cleared++; } }, true);
    assert.strictEqual(cleared, 1);
  });

  test('leaving in Speak Mode keeps it: it is the speak bar, which the next board still needs', function(assert) {
    var route = this.owner.lookup('route:user/board-alt/index');
    route.appState = EmberObject.create({ speak_mode: true });
    var cleared = 0;
    route.resetController({ reset_header_measurement: function() { cleared++; } }, true);
    assert.strictEqual(cleared, 0);
  });

  test('changing boards on the same page keeps it', function(assert) {
    var route = this.owner.lookup('route:user/board-alt/index');
    var cleared = 0;
    route.resetController({ reset_header_measurement: function() { cleared++; } }, false);
    assert.strictEqual(cleared, 0);
  });
});
