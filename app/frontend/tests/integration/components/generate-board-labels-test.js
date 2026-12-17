import { module, test } from 'qunit';
import RSVP from 'rsvp';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, click, fillIn } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';

// The labels box was filled through its content, which sets only the starting value: after a person typed labels,
// generating changed `labels` (what the board is built from) but not what the box showed (2026-12-16).
module('Integration | Component | generate-board labels', function(hooks) {
  setupRenderingTest(hooks);

  test('generated labels replace typed ones in the box', async function(assert) {
    var persistence = this.owner.lookup('service:persistence');
    var realAjax = persistence.ajax;
    persistence.ajax = function() { return RSVP.resolve({ labels: 'apple, banana', description: 'Fruit words.' }); };
    try {
      await render(hbs`<GenerateBoard />`);
      await fillIn('#generate_board_prompt', 'Fruit for snack time');
      await fillIn('#generate_board_labels', 'typed first');
      await click('button.la-btn--ghost'); // "Suggest labels" (generate-board.hbs:86), the first ghost button
      assert.dom('#generate_board_labels').hasValue('apple, banana', 'the box shows the generated labels');
    } finally {
      persistence.ajax = realAjax;
    }
  });
});
