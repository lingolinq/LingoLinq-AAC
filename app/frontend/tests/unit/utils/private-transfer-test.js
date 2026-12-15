import { module, test } from 'qunit';
import { sendFromBoard, receiveTransfer, transferHref } from 'frontend/utils/private_board_transfer';

module('Unit | Utility | Private transfer', function(hooks) {
  let tab, original, listen, reads, panel, controller;
  const site = 'https://app.mycoughdrop.com';
  const labels = { connecting: 'waiting', failed: 'failed', done: 'done' };

  hooks.beforeEach(function() {
    original = window.open;
    controller = new AbortController();
    reads = [];
    tab = {
      location: { origin: site, pathname: '/test/home', replace() {} },
      document: document.implementation.createHTMLDocument('Test'),
      addEventListener(name, handler) { listen = handler; },
      removeEventListener() { listen = null; },
      postMessage(data, origin, ports) {
        if (origin === site && listen) { listen({ data, origin: window.location.origin, ports }); }
      },
      persistence: {
        ajax(url) {
          reads.push(url);
          const home = url.endsWith('/home');
          return Promise.resolve({
            account: 'omit', board: {
              key: home ? 'test/home' : 'test/food', id: home ? '1_10' : '1_20',
              name: home ? 'Home' : 'Food', public: false, permissions: { edit: true },
              grid: { rows: 1, columns: 1, order: [[1]] },
              buttons: [{ id: 1, load_board: { key: home ? 'test/food' : 'test/home' } }],
              image_urls: { '1_5': 'https://example.com/test.png' }
            }
          });
        }
      }
    };
    tab.top = tab;
    window.open = () => tab;
    sendFromBoard(tab, window.location.origin, labels);
    panel = tab.document.getElementById('ll-transfer');
  });

  hooks.afterEach(function() {
    window.open = original;
    controller.abort();
    if (listen) {
      const { port1, port2 } = new MessageChannel();
      tab.postMessage('lingolinq:board-import', site, [port2]);
      port1.postMessage({ cancel: true });
      port1.close();
    }
  });

  test('both ends exchange a cyclic set over real message ports, without shipping account metadata', async function(assert) {
    const file = await receiveTransfer({ signal: controller.signal, current: () => true });
    const bundle = JSON.parse(await file.text());
    assert.deepEqual(reads, ['/api/v1/boards/test/home', '/api/v1/boards/test/food']);
    assert.strictEqual(bundle.boards.length, 2);
    const data = bundle.boards[0].data;
    assert.strictEqual(data.board.image_urls['1_5'], 'https://example.com/test.png');
    assert.strictEqual(data.account, undefined);
    assert.strictEqual(data.board.permissions, undefined);
    assert.true(bundle.boards.every(b => b.data.board.visibility === 'private'));
    assert.true(decodeURIComponent(transferHref()).includes(JSON.stringify(window.location.origin)));
  });

  test('an unrelated window origin and an unrelated board path cannot read private pages', async function(assert) {
    const { port1, port2 } = new MessageChannel();
    listen({ data: 'lingolinq:board-import', origin: 'https://example.com', ports: [port2] });
    assert.strictEqual(panel.textContent, 'waiting');
    assert.strictEqual(typeof listen, 'function');
    const result = new Promise(resolve => {
      port1.onmessage = event => {
        if (event.data.root) { port1.postMessage({ path: 'test/unrelated' }); }
        else { resolve(event.data); }
      };
    });
    tab.postMessage('lingolinq:board-import', site, [port2]);
    assert.deepEqual(await result, { error: true });
    assert.deepEqual(reads, []);
    assert.strictEqual(panel.textContent, 'failed');
    port1.close();
  });
});
