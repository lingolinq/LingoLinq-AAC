import { module, test } from 'qunit';
import { waitUntil } from '@ember/test-helpers';
import { setupTest } from '../../helpers';
import EmberObject from '@ember/object';
import BoardIndexController from 'frontend/controllers/board/index';

/* #1480: outside Speak Mode the Basic board's toolbar wraps to two rows in a narrower window. The board's
 * top offset (the `#within_ember.board-alt-view #content` padding in app.scss) and its height
 * (computeHeight) both add `--speak-bar-extra` / `extra_header_height`, which only Speak Mode published, so
 * the second row covered the board's top row. Outside Speak Mode the extra is now the toolbar's wrap. */
module('Unit | Controller | board/index toolbar wrap', function(hooks) {
  setupTest(hooks);

  hooks.afterEach(function() {
    if(this.controller) { this.controller.destroy(); this.controller = null; }
    if(this.header) { this.header.remove(); this.header = null; }
    document.documentElement.style.removeProperty('--speak-bar-extra');
  });

  function header(toolbar_width) {
    var el = document.createElement('header');
    el.innerHTML = '<div id="inner_header"><span id="normal_mode" style="display: flex; flex-wrap: wrap; gap: 6px; width: ' + toolbar_width + 'px;">'
      + '<a style="display: block; width: 100px; height: 42px;"></a>'
      + '<a style="display: block; width: 100px; height: 42px;"></a>'
      + '</span></div>';
    document.body.appendChild(el);
    return el;
  }

  function controller(route, test_ctx, speak_mode) {
    var ctrl = BoardIndexController.create({
      appState: EmberObject.create({ speak_mode: !!speak_mode, current_route: route, header_height: 70, extra_header_height: 0, speak_header_height: 0 })
    });
    test_ctx.computed = 0;
    ctrl.computeHeight = function() { test_ctx.computed++; };
    return ctrl;
  }

  test('on the Basic board, a wrapped toolbar publishes its second row for the board to reserve', function(assert) {
    this.header = header(150);
    this.controller = controller('user.board-alt.index', this);
    this.controller._on_header_resize();
    assert.strictEqual(this.controller.get('appState.extra_header_height'), 48, 'one 42px row plus the 6px gap');
    assert.strictEqual(document.documentElement.style.getPropertyValue('--speak-bar-extra'), '48px', 'the #content padding reads the same value');
    assert.strictEqual(this.computed, 1, 'the board height is recomputed');
  });

  test('on the Basic board, a one-row toolbar reserves nothing extra', function(assert) {
    this.header = header(400);
    this.controller = controller('user.board-alt.index', this);
    this.controller._on_header_resize();
    assert.strictEqual(this.controller.get('appState.extra_header_height'), 0);
    assert.strictEqual(this.computed, 0, 'nothing changed, so no recompute');
  });

  test('the wrap goes back to 0 when the window widens again', function(assert) {
    this.header = header(150);
    this.controller = controller('user.board-alt.index', this);
    this.controller._on_header_resize();
    this.header.querySelector('#normal_mode').style.width = '400px';
    this.controller._on_header_resize();
    assert.strictEqual(this.controller.get('appState.extra_header_height'), 0);
    assert.strictEqual(document.documentElement.style.getPropertyValue('--speak-bar-extra'), '0px');
  });

  test('no toolbar (the edit bar replaces it) reserves nothing extra', function(assert) {
    this.header = header(150);
    this.controller = controller('user.board-alt.index', this);
    this.controller._on_header_resize();
    this.header.querySelector('#normal_mode').remove();
    this.controller._on_header_resize();
    assert.strictEqual(this.controller.get('appState.extra_header_height'), 0);
    assert.strictEqual(document.documentElement.style.getPropertyValue('--speak-bar-extra'), '0px');
  });

  test('the measurement starts on the Basic board outside Speak Mode only', function(assert) {
    assert.expect(3);
    this.header = header(150);
    [['user.board-alt.index', false, true], ['user.board-alt.index', true, false], ['board.index', false, false]].forEach((c) => {
      var ctrl = controller(c[0], this, c[1]);
      var calls = 0;
      ctrl._setupSpeakBarObserver = function() { calls++; };
      ctrl._watch_basic_toolbar();
      assert.strictEqual(calls === 1, c[2], c[0] + (c[1] ? ' in Speak Mode' : ''));
      ctrl.destroy();
    });
  });

  test('asking for a height on the Basic board starts measuring, and a later resize is followed', async function(assert) {
    this.header = header(400);
    this.controller = controller('user.board-alt.index', this);
    this.controller.actions.compute_height.call(this.controller);
    assert.strictEqual(this.controller.get('appState.extra_header_height'), 0, 'one row to start with');

    this.header.querySelector('#normal_mode').style.width = '150px';
    await waitUntil(() => this.controller.get('appState.extra_header_height') === 48, { timeout: 2000 });
    assert.strictEqual(document.documentElement.style.getPropertyValue('--speak-bar-extra'), '48px');
  });

  test('ending Speak Mode on the Basic board measures the toolbar again', function(assert) {
    this.header = header(150);
    this.controller = controller('user.board-alt.index', this);
    this.controller._watchSpeakMode();
    assert.strictEqual(this.controller.get('appState.extra_header_height'), 48);
  });

  test('other board pages are left alone', function(assert) {
    this.header = header(150);
    this.controller = controller('board.index', this);
    this.controller._on_header_resize();
    assert.strictEqual(this.controller.get('appState.extra_header_height'), 0);
    assert.strictEqual(document.documentElement.style.getPropertyValue('--speak-bar-extra'), '');
  });

  test('leaving the page clears the measurement, which is on :root and outlives the board', function(assert) {
    this.header = header(150);
    this.controller = controller('user.board-alt.index', this);
    this.controller._on_header_resize();
    this.controller.reset_header_measurement();
    assert.strictEqual(this.controller.get('appState.extra_header_height'), 0);
    assert.strictEqual(document.documentElement.style.getPropertyValue('--speak-bar-extra'), '');
  });
});
