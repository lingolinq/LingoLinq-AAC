import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { setupTest } from '../../helpers';
import { settled } from '@ember/test-helpers';
import capabilities from 'frontend/utils/capabilities';
import modal from 'frontend/utils/modal';
import scanner from 'frontend/utils/scanner';
import sync from 'frontend/utils/sync';
import buttonTracker from 'frontend/utils/raw_events';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';

/* Starting a scan in iOS Safari with no screen action used to warn that "the keyboard may keep popping up". The
 * scanner's hidden input is a checkbox (utils/scanner.js generate_input), which brings up no keyboard, and the
 * warning ran on every board change. iPhone Safari had it; since the iPad is iOS (#1201) iPad Safari would too. */
// Every buttonTracker setting check_scanning writes (services/app-state.js), put back after each test.
var TRACKER_KEYS = ['any_select', 'cancel_keycode', 'dwell_animation', 'dwell_arrow_speed', 'dwell_cursor', 'dwell_delay',
  'dwell_enabled', 'dwell_gravity', 'dwell_icon', 'dwell_modeling', 'dwell_no_cutoff', 'dwell_release_distance', 'dwell_selection',
  'dwell_timeout', 'dwell_type', 'head_tracking', 'keyboard_listen', 'left_screen_action', 'multi_touch_modeling', 'next_keycode',
  'prev_keycode', 'right_screen_action', 'scan_modeling', 'scanning_enabled', 'select_expression', 'select_keycode', 'skip_header'];

module('Unit | Service | app-state scanning in iOS Safari', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    this.svc = this.owner.lookup('service:app-state');
    this.stashes = this.owner.lookup('service:stashes');
    this.saved = { system: capabilities.system, installed_app: capabilities.installed_app, mode: this.stashes.get('current_mode') };
    var tracker = this.savedTracker = {};
    TRACKER_KEYS.forEach(function(key) { tracker[key] = buttonTracker[key]; });
    var warnings = this.warnings = [];
    stub(modal, 'warning', function(text) { warnings.push(text); });
    stub(modal, 'is_open', function() { return false; });
    stub(sync, 'send_update', function() { });
    var starts = this.starts = [];
    stub(scanner, 'start', function(options) { starts.push(options); });
    stub(scanner, 'stop', function() { });
  });

  hooks.afterEach(async function() {
    await settled();
    restoreStubs();
    capabilities.system = this.saved.system;
    capabilities.installed_app = this.saved.installed_app;
    this.stashes.persist('current_mode', this.saved.mode);
    var tracker = this.savedTracker;
    TRACKER_KEYS.forEach(function(key) { buttonTracker[key] = tracker[key]; });
  });

  test('no keyboard warning when a scan starts in iOS Safari without screen actions', async function(assert) {
    capabilities.system = 'iOS';
    capabilities.installed_app = false;
    this.stashes.persist('current_mode', 'speak');
    this.svc.set('currentBoardState', { key: 'example/scan' });
    // A signed-in user is refreshed in the background (app-state's periodic reload); the stand-in answers it.
    this.svc.set('sessionUser', EmberObject.create({ preferences: { device: { scanning: true, scanning_mode: 'row', scanning_interval: 1000 } },
                                                     reload: function() { return RSVP.resolve(this); } }));
    this.svc.check_scanning();
    await settled();
    assert.true(this.starts.length > 0, 'the scan started, so the branch that warned ran');
    // Other speak-mode notices can appear here (a test browser has no local voices); only the keyboard one is in scope.
    assert.deepEqual(this.warnings.filter(function(text) { return /keyboard/i.test(text); }), [], 'no keyboard warning');
  });
});
