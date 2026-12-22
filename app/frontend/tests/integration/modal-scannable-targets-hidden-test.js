import { setupRenderingTest } from 'frontend/tests/helpers';
import { render } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import * as QUnit from 'qunit';
import modal from 'frontend/utils/modal';

/*
 * utils/modal.js#scannable_targets is the list the switch scanner steps through
 * (utils/scanner.js calls it). The GIF modal keeps a search row in the DOM with the
 * `hidden` attribute (components/gif.hbs, `la-gif-modal__search`), inside its
 * `.modal_targets` wrapper. Its Search `.btn` matched the selector, so once the modal
 * opened scannable (PR #1549) every scan cycle stopped on an invisible step: the
 * highlight jumped to the screen corner, and selecting it re-ran the search.
 *
 * A control inside a `[hidden]` element is never visible, so it is never a target.
 * The fixture mirrors the GIF markup: one visible button, one inside a hidden row,
 * plus the always-reachable close control. Asserted as an exact count.
 */
QUnit.module('Integration | modal scannable targets skip hidden controls', function(hooks) {
  setupRenderingTest(hooks);

  QUnit.test('a control inside a [hidden] row is not a scan target', async function(assert) {
    assert.expect(3);
    const original_is_open = modal.is_open;
    modal.is_open = function() { return true; };
    try {
      await render(hbs`
        <div class="modal-dialog">
          <button type="button" class="la-modal-close">x</button>
          <div class="modal_targets">
            <div class="search-row" hidden>
              <button type="button" class="btn btn-default">Search</button>
            </div>
            <button type="button" class="btn btn-default visible-pick">Pick</button>
          </div>
        </div>
      `);

      assert.dom('.search-row .btn').exists('precondition: the hidden row renders its button');
      const targets = Array.from(modal.scannable_targets());
      assert.strictEqual(targets.length, 2, 'only the close control and the visible button are targets');
      assert.notOk(targets.some((el) => el.closest('[hidden]')), 'no target sits inside a hidden element');
    } finally {
      modal.is_open = original_is_open;
    }
  });
});
