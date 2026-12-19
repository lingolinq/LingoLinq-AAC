import { module, test } from 'qunit';
import Service from '@ember/service';
import capabilities from 'frontend/utils/capabilities';
import { setupTest } from '../../helpers';

/* The Support page's iOS list (templates/support.hbs), the page twin of the support dialog. In the iOS app
 * (no_linky) the page shows ONLY that list, so an iPad, whose user agent says Mac (#1201), must count as iOS or
 * its app's Support page has an empty resource card. `ios` reads capabilities.ios_device (utils/platform_detect.js). */
module('Unit | Controller | support iOS list', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    this.owner.register('service:app-state', Service.extend({}));
    this.saved = capabilities.ios_device;
  });

  hooks.afterEach(function() {
    capabilities.ios_device = this.saved;
  });

  test('an iPad or iPhone gets the iOS list on the Support page', function(assert) {
    capabilities.ios_device = true;
    assert.true(this.owner.lookup('controller:support').get('ios'));
  });

  test('any other device does not get the iOS list on the Support page', function(assert) {
    capabilities.ios_device = false;
    assert.false(this.owner.lookup('controller:support').get('ios'));
  });
});
