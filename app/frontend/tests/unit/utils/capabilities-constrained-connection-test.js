import { module, test } from 'qunit';
import capabilities from 'frontend/utils/capabilities';

/*
 * capabilities.constrained_connection: true only when the browser says the person asked to save data or the
 * connection is 2G-like (GoogleChromeLabs Quicklink's rule). Safari, Firefox and iOS have no navigator.connection,
 * and an unknown value must keep today's behaviour (false).
 */
module('Unit | Utility | capabilities constrained_connection', function(hooks) {
  var saved = null;
  hooks.beforeEach(function() { saved = Object.getOwnPropertyDescriptor(navigator, 'connection'); });
  hooks.afterEach(function() {
    if (saved) { Object.defineProperty(navigator, 'connection', saved); } else { delete navigator.connection; }
  });
  var report = function(value) { Object.defineProperty(navigator, 'connection', { configurable: true, get: function() { return value; } }); };

  test('no connection information means not constrained', function(assert) {
    report(undefined);
    assert.false(capabilities.constrained_connection());
    report(null);
    assert.false(capabilities.constrained_connection());
    report({});
    assert.false(capabilities.constrained_connection(), 'no saveData and no effectiveType');
  });

  test('Data Saver on is constrained', function(assert) {
    report({ saveData: true, effectiveType: '4g' });
    assert.true(capabilities.constrained_connection());
    report({ saveData: false, effectiveType: '4g' });
    assert.false(capabilities.constrained_connection());
  });

  test('2G-like connections are constrained; 3g and 4g are not', function(assert) {
    report({ effectiveType: 'slow-2g' });
    assert.true(capabilities.constrained_connection(), 'slow-2g');
    report({ effectiveType: '2g' });
    assert.true(capabilities.constrained_connection(), '2g');
    report({ effectiveType: '3g' });
    assert.false(capabilities.constrained_connection(), '3g: a slow server answer can read as 3g on fast Wi-Fi');
    report({ effectiveType: '4g' });
    assert.false(capabilities.constrained_connection(), '4g');
  });

  test('a connection object that throws is not constrained', function(assert) {
    Object.defineProperty(navigator, 'connection', { configurable: true, get: function() { throw new Error('blocked'); } });
    assert.false(capabilities.constrained_connection());
  });
});
