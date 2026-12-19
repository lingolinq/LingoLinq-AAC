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

  test('missing records on a mixed board are checked once per kind without forwarding licensed art or account data', async function(assert) {
    tab.persistence.ajax = async url => {
      reads.push(url);
      if (url.endsWith('/images/1_1')) { return { image: { id: '1_1', protected: false,
        url: 'https://example.com/free.png', permissions: { edit: true }, name: 'omit-me' } }; }
      if (url.endsWith('/images/1_2')) { return { image: { id: '1_2', protected: true,
        protected_source: 'pcs', url: 'https://example.com/licensed.png' } }; }
      if (url.endsWith('/sounds/1_1')) { return { sound: { id: '1_1', protected: true } }; }
      const home = url.endsWith('/home');
      return { board: { id: home ? '1_10' : '1_20', key: home ? 'test/home' : 'test/food',
        protected: true, protected_settings: { media: true }, grid: { order: [[1, 2, 3]] },
        buttons: [{ id: 1, image_id: '1_1', sound_id: '1_1', load_board: { key: 'test/food' } },
          { id: 2, image_id: '1_2' }, { id: 3, image_id: '1_1' }],
        image_urls: { '1_1': 'https://example.com/free.png', '1_2': 'https://example.com/licensed.png',
          '1_9': 'https://example.com/unused.png' }, sound_urls: { '1_1': 'https://example.com/licensed.mp3' }
      } };
    };
    const file = await receiveTransfer({ signal: controller.signal, current: () => true });
    const body = await file.text();
    assert.deepEqual(reads.sort(), ['/api/v1/boards/test/food', '/api/v1/boards/test/home',
      '/api/v1/images/1_1', '/api/v1/images/1_2', '/api/v1/sounds/1_1']);
    assert.false(/licensed|unused|omit-me|permissions/.test(body));
    const pages = JSON.parse(body).boards;
    assert.strictEqual(pages.length, 2);
    assert.true(pages.every(p => p.data.board.image_urls['1_1'] === 'https://example.com/free.png'));
    assert.true(pages.every(p => p.data.images.some(item => item.protected_source === 'pcs')));
    assert.true(pages.every(p => p.data.sounds[0].protected));
  });

  test('mixed board lookup ignores unsafe paths, mismatched records and denied requests', async function(assert) {
    tab.persistence.ajax = async url => {
      reads.push(url);
      if (url.endsWith('/images/1_1')) { return { image: { id: '1_9', protected: false, url: 'https://example.com/wrong.png' } }; }
      if (url.endsWith('/images/1_2')) { throw new Error('denied'); }
      return { board: { id: '1_10', key: 'test/home', protected_settings: { media: true }, grid: { order: [[1, 2, 3]] },
        buttons: [{ id: 1, image_id: '1_1' }, { id: 2, image_id: '1_2' }, { id: 3, image_id: '../users' }],
        image_urls: { '1_1': 'https://example.com/unknown.png', '1_2': 'https://example.com/denied.png',
          '../users': 'https://example.com/other.png' } } };
    };
    const file = await receiveTransfer({ signal: controller.signal, current: () => true });
    const body = await file.text();
    assert.deepEqual(reads.sort(), ['/api/v1/boards/test/home', '/api/v1/images/1_1', '/api/v1/images/1_2']);
    assert.false(body.includes('https://'));
    assert.strictEqual(JSON.parse(body).boards.length, 1);
  });

  test('returning to the importer offers a fresh port and reports connection before reading', async function(assert) {
    const send = tab.postMessage;
    const states = [];
    let offers = 0;
    tab.postMessage = (...args) => {
      offers++;
      if (offers === 1) { args[2][0].close(); return; }
      send(...args);
    };
    const result = receiveTransfer({ signal: controller.signal, current: () => true,
      onStage: stage => states.push(stage), progress: () => states.push('board') });
    window.dispatchEvent(new Event('focus'));
    assert.strictEqual(offers, 2);
    await result;
    assert.deepEqual(states, ['connected', 'board', 'board']);
    const total = offers;
    window.dispatchEvent(new Event('focus'));
    assert.strictEqual(offers, total);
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
