import { module, test } from 'qunit';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { click, render, waitFor } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';
import { bundledScene } from 'frontend/utils/visual-scenes';
import speecher from 'frontend/utils/speecher';
import scanner, { scene_scan_options } from 'frontend/utils/scanner';

module('Integration | Visual Scenes viewer', function(hooks) {
  setupRenderingTest(hooks);

  hooks.afterEach(restoreStubs);

  test('axis scanning uses the scene controls and restores the board scan mode on exit', function(assert) {
    const options = { scan_mode: 'axes', interval: 1000 };
    const inScene = scene_scan_options(options, true);
    assert.strictEqual(inScene.scan_mode, 'button');
    assert.strictEqual(inScene.interval, options.interval);
    assert.strictEqual(scene_scan_options(inScene, false).scan_mode, 'axes');
    assert.strictEqual(options.scan_mode, 'axes');
  });

  test('hotspots and alternative buttons speak each phrase once', async function(assert) {
    const speech = [];
    stub(speecher, 'speak_text', value => speech.push(value));
    this.set('scene', { ...bundledScene('demo-zoo'), imagePath: 'images/door.webp' });
    await render(hbs`<ActivityViewer @scene={{this.scene}} />`);

    const giraffe = this.element.querySelector('button[aria-label="Giraffe"]');
    const butterfly = this.element.querySelector('button[aria-label="Butterfly"]');
    await click(giraffe);
    const { element_index, element_index_advanced, last_spoken_elem, options, scanning_distances,
      current_element } = scanner;
    try {
      scanner.pick_elem(scanner.find_elem(butterfly));
    } finally {
      Object.assign(scanner, { element_index, element_index_advanced, last_spoken_elem, options,
        scanning_distances, current_element });
    }
    await click('.activity-viewer__controls[role="group"] button:first-child');
    assert.deepEqual(speech, ['Look at the giraffe!', 'A butterfly!', 'Look at the giraffe!']);
    assert.strictEqual(giraffe.style.left, '41%');
    assert.strictEqual(giraffe.style.width, '24%');
    assert.strictEqual(butterfly.style.top, '40%');
  });

  test('keeps phrase buttons available after an image error', async function(assert) {
    this.set('scene', { ...bundledScene('demo-zoo'), imagePath: 'images/missing-visual-scene.webp' });
    await render(hbs`<ActivityViewer @scene={{this.scene}} />`);
    await waitFor('.activity-viewer [role="status"]');
    assert.dom('.activity-viewer__hotspot').doesNotExist();
    assert.dom('.activity-viewer__controls[role="group"] button').exists({ count: 2 });
    assert.dom('[role="status"]').includesText('unavailable');
  });
});
