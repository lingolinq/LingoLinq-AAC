import { module, test } from 'qunit';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, settled } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import EmberObject from '@ember/object';
import Service from '@ember/service';

/* The board header's "Set as Home" and the phone menu's item (templates/application.hbs) both render
 * `{{#if (basic-offers-set-home)}}` (#1032). This renders that gate and checks it follows the trial, the board on
 * screen and the home-board answer as they change, without a re-render. */
module('Integration | Helper | basic-offers-set-home', function(hooks) {
  setupRenderingTest(hooks);

  test('the Set as Home gate follows the trial and the board', async function(assert) {
    this.owner.unregister('service:app-state');
    this.owner.register('service:app-state', Service.extend({
      currentUser: EmberObject.create({ id: '1_3', user_name: 'slp_ana' }),
      currentBoardState: { key: 'lingolinq/vocal-flair-60' },
      current_board_not_home_or_supervising: true,
      basic_try_home: null
    }));
    var appState = this.owner.lookup('service:app-state');
    await render(hbs`{{#if (basic-offers-set-home)}}SET{{/if}}`);
    assert.dom(this.element).hasText('SET', 'not home, no trial: offered');

    appState.set('basic_try_home', { key: 'lingolinq/vocal-flair-60', user_id: '1_3', user_name: 'slp_ana' });
    await settled();
    assert.dom(this.element).hasText('', 'during your own trial: hidden');

    appState.set('currentBoardState', { key: 'slp_ana/core' });
    await settled();
    assert.dom(this.element).hasText('SET', 'another board, outside the trial: offered again');

    appState.set('current_board_not_home_or_supervising', false);
    await settled();
    assert.dom(this.element).hasText('', 'the home board: hidden');
  });
});
