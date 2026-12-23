import { module, test } from 'qunit';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { click, fillIn, render, select } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import Service from '@ember/service';

module('Integration | Visual Scenes sidebar button editor', function(hooks) {
  setupRenderingTest(hooks);

  hooks.beforeEach(function() {
    const closed = this.closed = [];
    this.owner.register('service:modal', Service.extend({
      close(value) { closed.push(value); }
    }));
  });

  test('saves literal speech and an image with a persistent identity', async function(assert) {
    this.set('options', { visualScenes: false });
    await render(hbs`<SidebarButtonEditor @options={{this.options}} />`);
    assert.dom('option[value="scene"]').doesNotExist();
    await fillIn('#sidebar-button-label', 'Help');
    await fillIn('#sidebar-button-speech', 'I need help. && :clear (please)');
    await fillIn('#image_url', '/images/lingolinq-board-icon.png');
    await click('button[type="submit"]');
    const entry = this.closed[0]?.entry;
    assert.strictEqual(this.closed.length, 1);
    assert.strictEqual(entry?.speech, 'I need help. && :clear (please)');
    assert.strictEqual(entry?.image, '/images/lingolinq-board-icon.png');
    assert.true(/^[0-9a-f]{32}$/.test(entry?.sidebar_button_id));
  });

  test('can turn an existing sidebar button into a Zoo launcher', async function(assert) {
    const id = '0123456789abcdef0123456789abcdef';
    this.set('options', {
      visualScenes: true,
      entry: { sidebar_button_id: id, sidebar_button_type: 'speak', name: 'Help', speech: 'I need help.' }
    });
    await render(hbs`<SidebarButtonEditor @options={{this.options}} />`);
    await fillIn('#sidebar-button-label', 'Zoo');
    await select('#sidebar-button-kind', 'scene');
    await click('button[type="submit"]');
    assert.deepEqual(this.closed[0]?.entry, {
      name: 'Zoo', image: '/images/lingolinq-board-icon.png', special: true,
      sidebar_button_id: id, sidebar_button_type: 'scene', scene_id: 'demo-zoo'
    });
  });
});
