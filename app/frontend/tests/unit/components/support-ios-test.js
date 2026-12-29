import { module, test } from 'qunit';
import Service from '@ember/service';
import capabilities from 'frontend/utils/capabilities';
import { setupTest } from '../../helpers';

/* The support dialog's iOS list (components/support.hbs). In the iOS app (no_linky) the dialog shows ONLY that
 * list, so an iPad, whose user agent says Mac (#1201), must count as iOS or its app's support dialog is empty.
 * `ios` reads capabilities.ios_device (utils/platform_detect.js). */
module('Unit | Component | support iOS list', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    this.owner.register('service:app-state', Service.extend({}));
    this.saved = capabilities.ios_device;
  });

  hooks.afterEach(function() {
    capabilities.ios_device = this.saved;
  });

  test('an iPad or iPhone gets the iOS list', function(assert) {
    capabilities.ios_device = true;
    assert.true(this.owner.factoryFor('component:support').create().get('ios'));
  });

  test('any other device does not', function(assert) {
    capabilities.ios_device = false;
    assert.false(this.owner.factoryFor('component:support').create().get('ios'));
  });
});
