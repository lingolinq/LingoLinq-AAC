import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, click, settled } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import * as QUnit from 'qunit';

/* The dropdown remembered the label of the last picked option and preferred it over the selection, so a page that
   set the selection from code after a pick (Contact's Clear, a cleared filter) kept showing the old pick (2026-12-16). */
QUnit.module('Integration | Component | bound-select page changes the selection', function(hooks) {
  setupRenderingTest(hooks);

  hooks.beforeEach(function() {
    this.set('content', [{ id: 'a', name: 'Apples' }, { id: 'b', name: 'Bananas' }, { id: 'c', name: 'Cherries' }]);
    this.set('selection', 'a');
    var context = this;
    this.set('follow', function(id) { context.set('selection', id); });
  });

  function shown() { return document.querySelector('.bound-select__trigger-text').textContent.trim(); }
  async function pick(name) {
    await click('.bound-select__trigger');
    var option = Array.from(document.querySelectorAll('.bound-select__option')).find(function(o) { return o.textContent.trim() === name; });
    await click(option);
  }

  QUnit.test('shows the value the page sets after a pick', async function(assert) {
    await render(hbs`<BoundSelect @content={{this.content}} @selection={{this.selection}} @action={{this.follow}} />`);
    await pick('Bananas');
    assert.strictEqual(shown(), 'Bananas', 'the pick is shown');
    this.set('selection', 'c');
    await settled();
    assert.strictEqual(shown(), 'Cherries', 'the value the page set is shown');
  });

  QUnit.test('shows the first value again when the page resets to it after a pick', async function(assert) {
    await render(hbs`<BoundSelect @content={{this.content}} @selection={{this.selection}} @action={{this.follow}} />`);
    await pick('Bananas');
    this.set('selection', 'a'); // as Contact's Clear does: back to the starting value
    await settled();
    assert.strictEqual(shown(), 'Apples');
  });

  QUnit.test('shows the prompt when the page clears the selection after a pick', async function(assert) {
    await render(hbs`<BoundSelect @content={{this.content}} @selection={{this.selection}} @action={{this.follow}} @prompt="Choose a fruit" />`);
    await pick('Bananas');
    this.set('selection', '');
    await settled();
    assert.strictEqual(shown(), 'Choose a fruit');
  });

  // The remembered label is the only way an option with an empty id is shown (selectedItem treats '' and null as no
  // selection), so it must stay when the page keeps the pick: telemetry's "All organization communicators" is id ''.
  QUnit.test('keeps showing a picked option whose id is empty', async function(assert) {
    this.set('content', [{ id: '', name: 'All' }, { id: 'b', name: 'Bananas' }]);
    this.set('selection', 'b');
    await render(hbs`<BoundSelect @content={{this.content}} @selection={{this.selection}} @action={{this.follow}} />`);
    await pick('All');
    assert.strictEqual(shown(), 'All');
  });

  QUnit.test('keeps showing a picked option whose id is null', async function(assert) {
    this.set('content', [{ id: null, name: '[ Select User ]' }, { id: 'b', name: 'Bananas' }]);
    this.set('selection', 'b');
    await render(hbs`<BoundSelect @content={{this.content}} @selection={{this.selection}} @action={{this.follow}} />`);
    await pick('[ Select User ]');
    assert.strictEqual(shown(), '[ Select User ]');
  });
});
