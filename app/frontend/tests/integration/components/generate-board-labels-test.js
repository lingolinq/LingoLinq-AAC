import { module, test } from 'qunit';
import RSVP from 'rsvp';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, click, fillIn } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';

// The labels box was filled through its content, which sets only the starting value: after a person typed labels,
// generating changed `labels` (what the board is built from) but not what the box showed (2026-12-16).
module('Integration | Component | generate-board labels', function(hooks) {
  setupRenderingTest(hooks);

  test('generated labels and description replace typed ones in their boxes', async function(assert) {
    var persistence = this.owner.lookup('service:persistence');
    var realAjax = persistence.ajax;
    persistence.ajax = function() { return RSVP.resolve({ labels: 'apple, banana', description: 'Fruit words.' }); };
    try {
      await render(hbs`<GenerateBoard />`);
      await fillIn('#generate_board_prompt', 'Fruit for snack time');
      await fillIn('#generate_board_labels', 'typed first');
      await fillIn('#generate_board_description', 'typed description');
      var suggest = Array.from(this.element.querySelectorAll('button')).find(function(b) { return /Generate with AI/.test(b.textContent); });
      await click(suggest);
      assert.dom('#generate_board_labels').hasValue('apple, banana', 'the box shows the generated labels');
      assert.dom('#generate_board_description').hasValue('Fruit words.', 'and the generated description');
    } finally {
      persistence.ajax = realAjax;
    }
  });
});
