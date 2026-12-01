import * as QUnit from 'qunit';
import { module, test } from 'qunit';
import { cancelLeftoverSpeakModeWork } from 'frontend/tests/helpers/speak-mode-leftovers';

/*
 * tests/test-helper.js registers cancelLeftoverSpeakModeWork (tests/helpers/speak-mode-leftovers.js) as a global
 * beforeEach and afterEach. Each hook alone keeps the two-test modules in fullscreen-check-stops-test.js and
 * sync-message-resend-test.js green (the earlier test's pending work is cancelled by one or the other), so neither of
 * those notices one hook line being dropped. This test pins both.
 */
module('Unit | Helper | speak-mode leftovers hooks', function() {
  test('the cancel is registered as a global beforeEach and afterEach', function(assert) {
    assert.true((QUnit.config.globalHooks.beforeEach || []).includes(cancelLeftoverSpeakModeWork), 'global beforeEach');
    assert.true((QUnit.config.globalHooks.afterEach || []).includes(cancelLeftoverSpeakModeWork), 'global afterEach');
  });
});
