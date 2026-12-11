import { module, test } from 'qunit';
import { setupTest } from '../../helpers';
import EmberObject from '@ember/object';
import BoardIndexController from 'frontend/controllers/board/index';

/* In speak mode, _updateFromSpeakBarResize publishes how far the header runs past `--topbar-height`
 * (`extra_header_height` and `--speak-bar-extra`, which the #sidebar and #sidebar_tease margins in
 * app.scss add). :root sets `--topbar-height: calc(68px + var(--safe-top))`, and a custom property that
 * holds calc() reads back from getComputedStyle as text wherever CSS `@property` is missing (Safari and
 * the iOS WebView before 16.4, Firefox before 128). parseFloat of that text is NaN, and the read fell
 * back to the speak bar's size preference, so on those phones the sidebar dropped by about the status
 * bar's height. */
module('Unit | Controller | board/index speak bar extra', function(hooks) {
  setupTest(hooks);

  hooks.afterEach(function() {
    if(this.controller) { this.controller.destroy(); this.controller = null; }
    if(this.header) { this.header.remove(); this.header = null; }
    document.documentElement.style.removeProperty('--safe-top');
  });

  test('the header\'s height past --topbar-height, with the status bar counted in --topbar-height', function(assert) {
    document.documentElement.style.setProperty('--safe-top', '47px');
    this.header = document.createElement('header');
    this.header.innerHTML = '<div id="inner_header" style="height: 200px;"></div>';
    document.body.appendChild(this.header);
    this.controller = BoardIndexController.create({
      appState: EmberObject.create({ speak_mode: true, header_height: 70, extra_header_height: 0, speak_header_height: 0 })
    });
    this.controller.computeHeight = function() {};
    this.controller._updateFromSpeakBarResize();
    assert.strictEqual(this.controller.get('appState.extra_header_height'), 200 - (68 + 47));
  });
});
