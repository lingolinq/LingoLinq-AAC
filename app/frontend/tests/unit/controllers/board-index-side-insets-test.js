import { module, test } from 'qunit';
import { setupTest } from '../../helpers';
import EmberObject from '@ember/object';
import { run } from '@ember/runloop';
import BoardIndexController from 'frontend/controllers/board/index';
import capabilities from 'frontend/utils/capabilities';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';

/* The Basic board held sideways is padded clear of the notch (app.scss, `#within_ember.board-alt-view
 * > header, #content { padding-left/right: var(--safe-left/right) }`). computeHeight lays the grid out
 * at a fixed pixel width. On iOS that width is the header's inner width, which already leaves the
 * padding out; elsewhere it is window.innerWidth, so on Android (WebView 140+, which reports the
 * cutout and side navigation bar as insets) the grid ran past #content and its right column was cut
 * off. The side insets are 0 in a browser, so a browser's width does not change.
 */
module('Unit | Controller | board/index side insets on the Basic board', function(hooks) {
  setupTest(hooks);

  function svc(values) {
    return EmberObject.create(Object.assign({ addObserver: function() {}, removeObserver: function() {} }, values || {}));
  }

  function build(route) {
    var stashes = svc({ sidebarEnabled: false });
    return BoardIndexController.create({
      appState: EmberObject.create({
        stashes: stashes, current_route: route, speak_mode: false, eval_mode: false,
        header_height: 70, extra_header_height: 0, sidebar_visible: false,
        currentUser: EmberObject.create({ preferences: {} })
      }),
      stashes: stashes, persistence: svc(), router: svc()
    });
  }

  // Drive the real observer, as board-index-sidebar-width-test.js does.
  function layout(controller) {
    // eslint-disable-next-line ember/no-runloop
    run(function() { controller.appState.notifyPropertyChange('revision_id'); });
  }

  hooks.beforeEach(function() {
    stub(capabilities, 'system', 'Android');
  });
  hooks.afterEach(function() {
    if(this.controller) { this.controller.destroy(); this.controller = null; }
    if(this.header) { this.header.remove(); this.header = null; }
    restoreStubs();
    ['--safe-left', '--safe-right', '--sidebar-width'].forEach(function(v) { document.documentElement.style.removeProperty(v); });
  });

  test('Android, Basic board, side insets: the grid gives up the inset room', function(assert) {
    document.documentElement.style.setProperty('--safe-left', '30px');
    document.documentElement.style.setProperty('--safe-right', '12px');
    this.controller = build('user.board-alt.index');
    layout(this.controller);
    assert.strictEqual(this.controller.get('width'), window.innerWidth - 42);
  });

  test('Android, Basic board, no insets (a browser): the full window width, as before', function(assert) {
    this.controller = build('user.board-alt.index');
    layout(this.controller);
    assert.strictEqual(this.controller.get('width'), window.innerWidth);
  });

  /* iOS sizes the grid from the header's inner width, which already leaves the padding out (jQuery
     `.width()` is the content width). A padded header stands in for the real one; subtracting the
     insets again would give 558. */
  test('iOS, Basic board, side insets: the header\'s inner width, not reduced a second time', function(assert) {
    stub(capabilities, 'system', 'iOS');
    document.documentElement.style.setProperty('--safe-left', '30px');
    document.documentElement.style.setProperty('--safe-right', '12px');
    this.header = document.createElement('header');
    this.header.style.cssText = 'width: 600px; box-sizing: content-box; padding: 0 12px 0 30px;';
    document.body.appendChild(this.header);
    this.controller = build('user.board-alt.index');
    layout(this.controller);
    assert.strictEqual(this.controller.get('width'), 600);
  });

  test('Android, the older board page (not padded): the full window width', function(assert) {
    document.documentElement.style.setProperty('--safe-left', '30px');
    this.controller = build('board.index');
    layout(this.controller);
    assert.strictEqual(this.controller.get('width'), window.innerWidth);
  });
});
