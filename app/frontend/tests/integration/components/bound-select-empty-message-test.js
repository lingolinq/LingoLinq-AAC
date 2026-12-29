import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, click, fillIn } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import * as QUnit from 'qunit';

/* THE EMPTY ROW SAYS WHY IT IS EMPTY (2026-12-29). A searchable BoundSelect (the sign-up country and language
 * pickers, Preferences language) said "No options available" when a search found nothing, as if the list had no
 * choices at all. ModernSelect already says "No matches for your search" in that case; BoundSelect now does too,
 * with the same translation key. With no search, the message stays "No options available". */
QUnit.module('Integration | Component | bound-select empty message', function(hooks) {
  setupRenderingTest(hooks);

  function empty_text() {
    var el = document.querySelector('.bound-select__empty-text');
    return el ? el.textContent.trim() : null;
  }

  QUnit.test('a search that finds nothing says "No matches for your search"', async function(assert) {
    this.set('content', [{ id: 'en', name: 'English' }, { id: 'es', name: 'Spanish' }]);
    await render(hbs`<BoundSelect @select_id="empty_search" @content={{this.content}} @selection="en" @searchable={{true}} @search_placeholder="Search languages" />`);
    await click('.bound-select__trigger');
    await fillIn('.bound-select__search-input', 'zzzz');
    assert.strictEqual(empty_text(), 'No matches for your search');
  });

  QUnit.test('an empty list with no search says "No options available"', async function(assert) {
    this.set('content', []);
    await render(hbs`<BoundSelect @select_id="empty_plain" @content={{this.content}} @selection="" @searchable={{true}} @search_placeholder="Search" />`);
    await click('.bound-select__trigger');
    assert.strictEqual(empty_text(), 'No options available');
  });
});
