import modal from 'frontend/utils/modal';
import { module, test } from 'qunit';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, click, fillIn, waitFor, waitUntil } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';

module('Integration | Component | CoughDrop set', function(hooks) {
  setupRenderingTest(hooks);

  test('private sets can use the signed-in export without changing visibility or requesting a board', async function(assert) {
    this.owner.lookup('service:app-state').set('currentUser', { feature_flags: { coughdrop_url_import: true } });
    await render(hbs`<ImportFromJsonBundle />`);
    await click('#import-link');
    assert.dom('#coughdrop-link-help').includesText('every linked board');
    assert.dom('#coughdrop-link-help').includesText('home board without protected vocabulary');
    assert.dom('#coughdrop-link-help').includesText('skip linked boards with protected vocabulary');
    await click('#import-back');
    assert.dom('#import-app').includesText('In another AAC app');
    await click('#import-app');
    await click('#app-coughdrop');
    assert.dom('#coughdrop-board-url').doesNotExist();
    assert.dom('#transfer-bookmark').isVisible();
    assert.dom('#show-export-steps').hasAttribute('aria-expanded', 'false');
    await click('#show-export-steps');
    assert.dom('#download-instructions .md-json-bundle-export__bookmarklet').isVisible();
    assert.dom('#import_json_bundle_file').isVisible();
    assert.dom('.md-json-bundle-export__lead').includesText('stay private');
    await click('#import-back');
    await click('#import-back');
    await click('#import-link');
    assert.dom('#coughdrop-board-url').isVisible();
    assert.dom('#import_json_bundle_file').doesNotExist();
  });

  test('keeps the file path and hides the URL option without the flag', async function(assert) {
    this.owner.lookup('service:app-state').set('currentUser', { feature_flags: {} });
    await render(hbs`<ImportFromJsonBundle />`);
    assert.dom('#import_json_bundle_file').exists();
    assert.dom('#coughdrop-board-url').doesNotExist();
  });

  test('rejects other sites before fetching and keeps the private export available', async function(assert) {
    this.owner.lookup('service:app-state').set('currentUser', { feature_flags: { coughdrop_url_import: true } });
    await render(hbs`<ImportFromJsonBundle />`);
    await click('#import-link');
    await fillIn('#coughdrop-board-url', 'https://example.com/test/home');
    await click('#import-coughdrop-set');
    await waitFor('[role="alert"]');
    assert.dom('[role="alert"]').includesText('CoughDrop');
    assert.dom('#import-coughdrop-set').isNotDisabled();
    await click('#import-back');
    await click('#import-app');
    await click('#app-coughdrop');
    assert.dom('#transfer-bookmark').isVisible();
    await click('#show-export-steps');
    assert.dom('#download-instructions .md-json-bundle-export__bookmarklet').isVisible();
  });

  test('one submit passes a complete, private set to the existing upload', async function(assert) {
    this.owner.lookup('service:app-state').set('currentUser', { feature_flags: { coughdrop_url_import: true } });
    assert.expect(5);
    const original = { fetch: window.fetch, cg: window.cg, open: modal.open, close: modal.close };
    const uploads = [];
    try {
      window.fetch = async url => {
        const home = url.endsWith('/home');
        return new Response(JSON.stringify({ board: {
          key: home ? 'test/home' : 'test/food', id: home ? '1_10' : '1_20', public: true,
          grid: { rows: 1, columns: 1, order: [[1]] },
          buttons: home ? [{ id: 1, load_board: { key: 'test/food' } }] : [{ id: 1, label: 'Eat' }]
        } }));
      };
      window.cg = {
        upload_for_processing(file, endpoint, params, progressor, options) {
          uploads.push({ file, endpoint, options });
          return Promise.resolve([]);
        }
      };
      modal.open = () => {};
      modal.close = () => {};
      await render(hbs`<ImportFromJsonBundle />`);
      await click('#import-link');
      await fillIn('#coughdrop-board-url', 'https://app.mycoughdrop.com/test/home');
      await click('#import-coughdrop-set');
      await waitUntil(() => uploads.length > 0);
      assert.strictEqual(uploads.length, 1);
      assert.strictEqual(uploads[0].endpoint, '/api/v1/boards/from_json_bundle');
      assert.strictEqual(uploads[0].options.blob, uploads[0].file);
      const bundle = JSON.parse(await uploads[0].file.text());
      assert.deepEqual(bundle.boards.map(entry => entry.key), ['test/home', 'test/food']);
      assert.true(bundle.boards.every(entry => entry.data.board.public === false));
    } finally {
      window.fetch = original.fetch;
      window.cg = original.cg;
      modal.open = original.open;
      modal.close = original.close;
    }
  });
});
