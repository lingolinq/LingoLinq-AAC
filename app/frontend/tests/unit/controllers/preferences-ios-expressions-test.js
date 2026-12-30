import { module, test } from 'qunit';
import { setupTest } from '../../helpers';
import capabilities from 'frontend/utils/capabilities';

/* Facial-expression selection on iOS offered "tongue" and "puff". Head tracking always listens through the webcam
 * tracker (window.weblinger, public/weblinger/weblinger.js; capabilities.head_tracking.listen), which never reports
 * either, so a person set up with one could never select. They are not offered, with or without a native tracker. */
module('Unit | Controller | user/preferences iOS expression list', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    this.saved = { system: capabilities.system, head_tracking: capabilities.head_tracking, weblinger: window.weblinger };
    capabilities.system = 'iOS';
  });

  hooks.afterEach(function() {
    capabilities.system = this.saved.system;
    capabilities.head_tracking = this.saved.head_tracking;
    window.weblinger = this.saved.weblinger;
  });

  function ids(controller) {
    return controller.get('expressionList').map(function(e) { return e.id; });
  }

  test('with only the webcam tracker, iOS offers no gesture it cannot detect', function(assert) {
    capabilities.head_tracking = Object.assign({}, this.saved.head_tracking, { available: false });
    window.weblinger = window.weblinger || {};
    var list = ids(this.owner.lookup('controller:user/preferences'));
    assert.true(list.includes('smile'), 'the webcam gestures are offered');
    assert.false(list.includes('tongue'), 'no tongue');
    assert.false(list.includes('puff'), 'no puff');
  });

  test('with a native tracker reported, iOS still offers only what the webcam tracker detects', function(assert) {
    capabilities.head_tracking = Object.assign({}, this.saved.head_tracking, { available: true });
    var list = ids(this.owner.lookup('controller:user/preferences'));
    assert.deepEqual(list, ['smile', 'mouth_open', 'kiss', 'wink', 'smirk', 'eyebrows']);
  });
});
