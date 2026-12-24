import { module, test } from 'qunit';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { click, fillIn, find, render, triggerEvent, waitUntil } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import modal from 'frontend/utils/modal';

const obf = JSON.stringify({
  format: 'open-board-0.1', id: 'home', name: 'Home', buttons: [],
  grid: { rows: 1, columns: 1, order: [[null]] }
});

module('Integration | Component | Open Board import', function(hooks) {
  setupRenderingTest(hooks);
  let saved, selections, requests;

  hooks.beforeEach(async function() {
    this.owner.lookup('service:app-state').set('currentUser', { feature_flags: { coughdrop_url_import: true } });
    saved = { cg: window.cg, fetch: window.fetch, close: modal.close };
    selections = [];
    requests = [];
    modal.close = () => {};
    window.cg = { file_selected(type, files) { selections.push({ type, file: files[0] }); } };
    window.fetch = async (url, options) => {
      requests.push({ url, options });
      if (url.includes('login')) { return new Response('<html>Sign in</html>'); }
      if (url.includes('.obz')) { return new Response(new Uint8Array([80, 75, 3, 4, 1, 2])); }
      return new Response(obf);
    };
    await render(hbs`<ImportFromJsonBundle />`);
  });

  hooks.afterEach(function() {
    window.cg = saved.cg;
    window.fetch = saved.fetch;
    modal.close = saved.close;
  });

  test('offers standard files first and routes a local archive without a network request', async function(assert) {
    assert.dom('h3').hasText('Import boards');
    assert.dom('[data-import-choice]:first-of-type').hasAttribute('id', 'import-file');
    await click('#import-file');
    assert.dom('#open-board-file').isVisible();
    assert.dom('#open-board-help').includesText('.obf');
    assert.dom('#open-board-help').includesText('.obz');
    const input = find('#open-board-file');
    const transfer = new DataTransfer();
    transfer.items.add(new File(['test'], 'Food.OBZ'));
    input.files = transfer.files;
    await triggerEvent(input, 'change');
    assert.strictEqual(requests.length, 0);
    assert.strictEqual(selections.length, 1);
    assert.strictEqual(selections[0].type, 'board');
    assert.true(selections[0].file.name.endsWith('.obz'));
  });

  for (const type of ['obf', 'obz']) {
    test('a direct ' + type + ' link hands the file to the standard importer', async function(assert) {
      await click('#import-link');
      const url = 'https://example.com/export/test.' + type + '?download=1';
      await fillIn('#coughdrop-board-url', url);
      await click('#import-coughdrop-set');
      await waitUntil(() => selections.length === 1);
      assert.deepEqual(requests.map(r => r.url), [url]);
      assert.strictEqual(requests[0].options.credentials, 'omit');
      assert.strictEqual(requests[0].options.redirect, 'error');
      assert.strictEqual(requests[0].options.referrerPolicy, 'no-referrer');
      assert.strictEqual(selections[0].type, 'board');
      assert.true(selections[0].file.name.endsWith('.' + type));
      assert.strictEqual(selections[0].file.size, type === 'obz' ? 6 : obf.length);
    });
  }

  test('rejects insecure links, embedded credentials and sign-in pages before upload', async function(assert) {
    await click('#import-link');
    for (const url of ['http://example.com/home.obz', 'https://name@example.com/home.obf', 'https://example.com/login.obf']) {
      await fillIn('#coughdrop-board-url', url);
      await click('#import-coughdrop-set');
      await waitUntil(() => !!find('[role="alert"]'));
    }
    assert.deepEqual(requests.map(r => r.url), ['https://example.com/login.obf']);
    assert.strictEqual(selections.length, 0);
    assert.dom('#import-coughdrop-set').isNotDisabled();
    await click('#import-back');
    await click('#import-file');
    assert.dom('#open-board-file').isNotDisabled();
  });
});
