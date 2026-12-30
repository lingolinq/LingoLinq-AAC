import RSVP from 'rsvp';
import EmberObject from '@ember/object';
import Service from '@ember/service';
import { module, test } from 'qunit';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, click, settled } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import BoardHierarchy from 'frontend/utils/board_hierarchy';

// PR #1501 review: Try Again must not drop keyboard or switch focus, and the outcome is announced.
module('Integration | Component | board-privacy linked boards', function(hooks) {
  setupRenderingTest(hooks);

  hooks.beforeEach(function() {
    this.originals = {
      button_set: BoardHierarchy.load_with_button_set,
      live_links: BoardHierarchy.load_from_live_links
    };
    this.board = EmberObject.create({ id: '1_1', key: 'example/b1_1', public: false });
    this.owner.register('service:modal', Service.extend({
      getSettingsFor: () => ({ board: this.board }),
      setComponent() { },
      close() { }
    }));
  });

  hooks.afterEach(function() {
    BoardHierarchy.load_with_button_set = this.originals.button_set;
    BoardHierarchy.load_from_live_links = this.originals.live_links;
  });

  test('Try Again keeps focus on the boards and says what happened', async function(assert) {
    BoardHierarchy.load_with_button_set = function() { return RSVP.reject({}); };
    BoardHierarchy.load_from_live_links = function() { return RSVP.reject({}); };
    await render(hbs`<BoardPrivacy />`);

    const region = this.element.querySelector('.la-board-privacy-boards');
    const status = function() { return region.querySelector('[role="status"]'); };
    assert.ok(status(), 'the boards area has a status message');
    assert.strictEqual(status().textContent.trim(), 'There was an error trying to retrieve linked boards');

    const pending = RSVP.defer();
    BoardHierarchy.load_with_button_set = function() { return pending.promise; };
    await click(region.querySelector('button'));
    assert.strictEqual(document.activeElement, region, 'focus moves to the boards area, not the page');
    assert.strictEqual(status().textContent.trim(), 'Loading linked boards...');

    pending.resolve(BoardHierarchy.create({
      board: this.board,
      button_set: EmberObject.create({ buttons: [{ board_id: '1_1', linked_board_id: '1_2', linked_board_key: 'example/b1_2' }] }),
      options: {}
    }));
    await settled();
    assert.strictEqual(status().textContent.trim(), 'Linked boards loaded');
    assert.strictEqual(document.activeElement, region, 'focus stays on the boards area');
    assert.ok(region.querySelector('input[type="checkbox"]'), 'the linked boards are listed');
  });
});
