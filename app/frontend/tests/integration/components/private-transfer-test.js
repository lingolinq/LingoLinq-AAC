import { module, test } from 'qunit';
import { setupRenderingTest } from 'frontend/tests/helpers';
import { render, click, waitUntil, find } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import modal from 'frontend/utils/modal';

module('Integration | Component | Private transfer', function(hooks) {
  setupRenderingTest(hooks);
  let original, uploads, tab, session, ports, requests, reply;

  hooks.beforeEach(async function() {
    const app = this.owner.lookup('service:app-state');
    const user = { id: '1_10', user_name: 'test', feature_flags: { coughdrop_url_import: true } };
    app.setProperties({ currentUser: user, sessionUser: user });
    session = this.owner.lookup('service:session');
    session.setProperties({ isAuthenticated: true, user_id: '1_10' });
    original = { open: window.open, cg: window.cg, show: modal.open, close: modal.close };
    uploads = [];
    ports = [];
    requests = [];
    modal.open = modal.close = () => {};
    window.cg = { upload_for_processing(file, url) {
      uploads.push({ file, url });
      return Promise.resolve([]);
    } };
    reply = key => {
      const home = key === 'test/home';
      const load_board = home ? { id: '1_12' } : { key: 'test/home' };
      return { board: { key: home ? key : 'test/food', id: home ? '1_11' : '1_12',
        public: false, grid: { order: [[1]] }, buttons: [{ id: 1, load_board }] } };
    };
    tab = {
      opener: window, closed: false,
      location: { replace(url) { tab.url = url; } },
      postMessage(message, origin, [port]) {
        tab.origin = origin;
        ports.push(port);
        port.onmessage = event => {
          if (!event.data.path) { return; }
          requests.push(event.data.path);
          port.postMessage({ boardData: reply(event.data.path) });
        };
        port.postMessage({ root: 'test/home' });
      }
    };
    window.open = () => tab;
    await render(hbs`<ImportFromJsonBundle />`);
    await click('#import-app');
    await click('#app-coughdrop');
  });

  hooks.afterEach(function() {
    for (const port of ports) { port.close(); }
    window.open = original.open;
    window.cg = original.cg;
    modal.open = original.show;
    modal.close = original.close;
    session.setProperties({ isAuthenticated: false, user_id: null });
  });

  test('the bookmark starts one private import of the connected boards without a file picker', async function(assert) {
    assert.dom('#transfer-bookmark').includesText('Send to LingoLinq');
    await click('#start-private-transfer');
    await waitUntil(() => uploads.length === 1);
    assert.strictEqual(tab.opener, null);
    assert.strictEqual(tab.url, 'https://app.mycoughdrop.com/');
    assert.strictEqual(tab.origin, 'https://app.mycoughdrop.com');
    assert.deepEqual(requests, ['test/home', '1_12']);
    assert.strictEqual(uploads[0].url, '/api/v1/boards/from_json_bundle');
    const bundle = JSON.parse(await uploads[0].file.text());
    assert.strictEqual(bundle.root, 'test/home');
    assert.deepEqual(bundle.boards.map(b => b.key), ['test/home', 'test/food']);
    assert.true(bundle.boards.every(b => b.data.board.public === false));
    assert.strictEqual(bundle.boards[0].data.board.buttons[0].load_board.key, 'test/food');
  });

  for (const problem of ['blocked tab', 'inaccessible child', 'account changed']) {
    test(problem + ' prevents upload and leaves the file fallback available', async function(assert) {
      if (problem === 'blocked tab') { window.open = () => null; }
      const read = reply;
      reply = key => {
        if (problem === 'account changed') { session.set('user_id', '1_14'); }
        if (problem === 'inaccessible child' && key === '1_12') { return null; }
        return read(key);
      };
      await click('#start-private-transfer');
      await waitUntil(() => !!find('[role="alert"]'));
      assert.strictEqual(uploads.length, 0);
      assert.dom('#show-export-steps').isNotDisabled();
      await click('#show-export-steps');
      assert.dom('#import_json_bundle_file').isVisible();
      assert.dom('#start-private-transfer').isNotDisabled();
    });
  }

  test('cancelling before the board arrives cannot start an upload', async function(assert) {
    let offer;
    tab.postMessage = (message, origin, [port]) => { ports.push(port); offer = port; };
    await click('#start-private-transfer');
    await waitUntil(() => !!offer);
    await click('#stop-private-transfer');
    offer.postMessage({ root: 'test/home' });
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.strictEqual(requests.length, 0);
    assert.strictEqual(uploads.length, 0);
    assert.dom('#start-private-transfer').isNotDisabled();
  });
});
