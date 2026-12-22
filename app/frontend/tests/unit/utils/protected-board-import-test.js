import { module, test } from 'qunit';
import { setupTest } from 'frontend/tests/helpers';
import { collectSet, collectPrivateSet } from 'frontend/utils/coughdrop_set';
import { sendFromBoard } from 'frontend/utils/private_board_transfer';

function page(n, children, extra = {}) {
  const buttons = children.map((child, i) => ({
    id: i + 1, label: 'Open', load_board: { id: '1_' + child, key: 'test/b' + child }
  }));
  return { board: { id: '1_' + n, key: 'test/b' + n, public: true, buttons,
    grid: { order: [buttons.map(b => b.id)] }, ...extra } };
}

module('Unit | Utility | Protected board import', function(hooks) {
  setupTest(hooks);

  for (const source of ['link', 'bookmark']) {
    test(source + ' skips a protected branch without losing reachable siblings or counting a shared page twice', async function(assert) {
      const pages = {
        'test/b1': page(1, [2, 3, 2]), 'test/b2': page(2, [4], { protected: true, name: 'Restricted' }),
        'test/b3': page(3, [1, 2, 5]), 'test/b5': page(5, [], { protected_settings: { vocabulary: true } })
      };
      delete pages['test/b1'].board.buttons[2].load_board.key;
      const calls = [];
      const read = async key => { calls.push(key); return pages[key]; };
      let skipped = 0;
      const options = { onSkip: n => { skipped = n; } };
      const file = source === 'link' ? await collectSet('https://app.mycoughdrop.com/test/b1', {
        ...options, request: async url => new Response(JSON.stringify(await read(url.split('/boards/')[1])))
      }) : await collectPrivateSet('test/b1', read, options);
      const text = await file.text();
      const boards = JSON.parse(text).boards.map(entry => entry.data.board);
      assert.deepEqual(calls, ['test/b1', 'test/b2', 'test/b3', 'test/b5']);
      assert.strictEqual(skipped, 2);
      assert.false(text.includes('Restricted'));
      assert.deepEqual(boards.map(b => b.id), ['1_1', '1_3']);
      assert.deepEqual(boards[0].buttons.map(b => b.load_board?.id), [undefined, '1_3', undefined]);
      assert.strictEqual(boards[1].buttons[0].load_board.id, '1_1');
      assert.true(boards.every(b => b.public === false));
    });
  }

  for (const source of ['link', 'bookmark']) {
    test(source + ' keeps media-only pages and words, excludes vocabulary branches and strips paid source URLs', async function(assert) {
      const root = page(1, [2, 3], { protected: true, protected_settings: { media: true, media_sources: ['pcs'] },
        image_urls: { a: 'https://example.com/restricted.png' }, sound_urls: { b: 'https://example.com/restricted.mp3' } });
      Object.assign(root.board.buttons[1], { image_id: 'a', sound_id: 'b', vocalization: 'Open more' });
      root.images = [{ id: 'a', protected: true, protected_source: 'pcs', url: root.board.image_urls.a }];
      const pages = {
        'test/b1': root,
        'test/b2': page(2, [4], { protected_settings: { vocabulary: true, media: true } }),
        'test/b3': page(3, [1], { protected_settings: { media: true } })
      };
      let skipped = 0;
      const options = { onSkip: n => { skipped = n; } };
      const file = source === 'link' ? await collectSet('https://app.mycoughdrop.com/test/b1', {
        ...options, request: async url => new Response(JSON.stringify(pages[url.split('/boards/')[1]]))
      }) : await collectPrivateSet('test/b1', async path => pages[path], options);
      const text = await file.text();
      const boards = JSON.parse(text).boards.map(entry => entry.data.board);
      assert.deepEqual(boards.map(b => b.id), ['1_1', '1_3']);
      assert.strictEqual(skipped, 1);
      assert.false(text.includes('restricted.'));
      assert.true(boards[0].protected_settings.media);
      assert.strictEqual(boards[0].buttons[1].vocalization, 'Open more');
      assert.strictEqual(boards[0].buttons[1].load_board.id, '1_3');
      assert.strictEqual(boards[0].buttons[0].load_board, undefined);
    });
  }

  test('a free image stays available without transferring paid alternatives or protected audio', async function(assert) {
    const data = page(1, [1], { protected_settings: { media: true },
      image_urls: { a: 'https://example.com/free.png', 'a-pcs': 'https://example.com/restricted.png' } });
    data.images = [{ id: 'a', protected: false, alternates: [{ url: data.board.image_urls['a-pcs'] }] }];
    data.sounds = [{ id: 'a', ext_coughdrop_protected: true, url: 'https://example.com/restricted.mp3' }];
    Object.assign(data.board.buttons[0], { image_id: 'a', sound_id: 'a' });
    const file = await collectPrivateSet('test/b1', async () => data, {});
    const text = await file.text();
    assert.false(text.includes('restricted.'));
    assert.true(text.includes('free.png'));
    assert.true(JSON.parse(text).boards[0].data.sounds[0].protected);
  });

  test('a protected root or an unreadable page cannot become a partial import', async function(assert) {
    const opts = { onSkip() {} };
    for (const marker of [{ protected: true }, { protected_settings: { media: true, vocabulary: true } }, { categories: ['protected_vocabulary'] }]) {
      await assert.rejects(collectPrivateSet('test/b1', async () => page(1, [2], marker), opts), /protected/);
    }
    await assert.rejects(collectSet('https://app.mycoughdrop.com/test/b1', {
      ...opts, request: async url => url.endsWith('b1') ? new Response(JSON.stringify(page(1, [2]))) : new Response('', { status: 403 })
    }), /unavailable/);
  });

  test('the bookmark sends only a reference for a protected page and never authorizes its children', async function(assert) {
    let listener;
    const reads = [];
    const win = {
      document: document.implementation.createHTMLDocument('Test'),
      location: { origin: 'https://app.mycoughdrop.com', pathname: '/test/b1' },
      addEventListener(type, fn) { listener = fn; }, removeEventListener() {},
      persistence: { ajax(url) {
        reads.push(url);
        return Promise.resolve(page(1, [2], { protected: true, name: 'Restricted' }));
      } }
    };
    win.top = win;
    sendFromBoard(win, window.location.origin, {});
    const { port1, port2 } = new MessageChannel();
    const result = new Promise(resolve => {
      port1.onmessage = event => {
        if (event.data.root) { port1.postMessage({ path: 'test/b1' }); }
        else { resolve(event.data); }
      };
    });
    listener({ origin: window.location.origin, data: 'lingolinq:board-import', ports: [port2] });
    const data = await result;
    assert.deepEqual(data, { boardData: { board: { id: '1_1', key: 'test/b1', protected: true } } });
    const refusal = new Promise(resolve => { port1.onmessage = event => resolve(event.data); });
    port1.postMessage({ path: 'test/b2' });
    assert.deepEqual(await refusal, { error: true });
    assert.deepEqual(reads, ['/api/v1/boards/test/b1']);
    port1.close();
  });
});
