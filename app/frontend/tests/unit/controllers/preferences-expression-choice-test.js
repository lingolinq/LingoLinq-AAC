import { module, test } from 'qunit';
import { setupTest } from '../../helpers';
import capabilities from 'frontend/utils/capabilities';

/* Selecting by facial expression with no expression picked, or with one the tracker cannot detect (a "tongue" or
 * "puff" saved when iOS offered them), selects nothing. Preferences says so beside the picker
 * (`expression_needs_choice`, templates/user/preferences.hbs) so a supporter can pick one; the person's access
 * method is not changed behind their back. */
module('Unit | Controller | user/preferences expression needs a choice', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    this.saved = { system: capabilities.system, weblinger: window.weblinger };
    capabilities.system = 'iOS';
    window.weblinger = window.weblinger || {};
  });

  hooks.afterEach(function() {
    capabilities.system = this.saved.system;
    window.weblinger = this.saved.weblinger;
  });

  function withDevice(owner, device) {
    var c = owner.lookup('controller:user/preferences');
    c.set('pending_preferences', { device: device });
    return c;
  }

  test('a saved expression the tracker cannot detect asks for a choice', function(assert) {
    assert.true(withDevice(this.owner, { dwell_selection: 'expression', select_expression: 'tongue' }).get('expression_needs_choice'), 'tongue');
  });

  test('no expression picked asks for a choice', function(assert) {
    assert.true(withDevice(this.owner, { dwell_selection: 'expression' }).get('expression_needs_choice'));
  });

  test('wink on Android, which leaves it out of its list, needs nothing: the webcam tracker detects it', function(assert) {
    capabilities.system = 'Android';
    assert.false(withDevice(this.owner, { dwell_selection: 'expression', select_expression: 'wink' }).get('expression_needs_choice'));
  });

  test('a valid expression needs nothing while the tracker has not loaded', function(assert) {
    window.weblinger = undefined;
    capabilities.system = 'Desktop';
    assert.false(withDevice(this.owner, { dwell_selection: 'expression', select_expression: 'smile' }).get('expression_needs_choice'));
  });

  test('a detectable expression, or another selection method, needs nothing', function(assert) {
    assert.false(withDevice(this.owner, { dwell_selection: 'expression', select_expression: 'smile' }).get('expression_needs_choice'), 'smile');
    assert.false(withDevice(this.owner, { dwell_selection: 'dwell', select_expression: 'tongue' }).get('expression_needs_choice'), 'dwell selection');
  });
});
