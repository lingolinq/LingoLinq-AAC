import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, settled } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import * as QUnit from 'qunit';

/*
 * The drawer's Details button (KAN-31) opens a window, and opening a window replaces whatever window is open
 * (utils/modal.js open). The drawer sits above every window (z-index 10000 against .modal's 1050) and an open window
 * does not make the page behind it inert, so a Details click while another window was open threw that window away,
 * unsaved input and all, or cut a second copy's copying window off from its result. Details is offered only when no
 * other window, and no board preview, is open.
 */
QUnit.module('Integration | Component | copy-progress-drawer details', function(hooks) {
  setupRenderingTest(hooks);

  hooks.afterEach(function() {
    var modalSvc = this.owner.lookup('service:modal');
    modalSvc.set('currentTemplate', null);
    modalSvc.set('boardPreview', null);
    this.owner.lookup('service:copy-progress').dismiss();
  });

  QUnit.test('Details is offered while a copy runs and no other window is open, and hidden while one is', async function(assert) {
    var modalSvc = this.owner.lookup('service:modal');
    this.owner.lookup('service:copy-progress').minimize({ board_key: 'example/source' });
    await render(hbs`<CopyProgressDrawer />`);
    var details = function() {
      return Array.from(document.querySelectorAll('.ll-copy-drawer__btn')).filter(function(b) { return b.textContent.trim() === 'Details'; });
    };
    assert.strictEqual(details().length, 1, 'nothing open: Details is offered');

    modalSvc.set('currentTemplate', 'edit-board-details');
    await settled();
    assert.strictEqual(details().length, 0, 'another window is open: Details is hidden, so it cannot replace that window');

    modalSvc.set('currentTemplate', null);
    modalSvc.set('boardPreview', { board: {} });
    await settled();
    assert.strictEqual(details().length, 0, 'the board preview counts as open too');

    modalSvc.set('boardPreview', null);
    await settled();
    assert.strictEqual(details().length, 1, 'offered again once nothing is open');
  });
});
