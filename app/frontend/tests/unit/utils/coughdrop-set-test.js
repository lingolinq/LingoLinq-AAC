import { module, test } from 'qunit';
import { setupTest } from 'frontend/tests/helpers';
import { collectSet } from 'frontend/utils/coughdrop_set';

const home = 'https://www.mycoughdrop.com/test/home';
function page(id, key, links = [], overrides = {}) {
  const buttons = links.map((load_board, i) => ({ id: i + 1, label: 'Open', load_board }));
  return new Response(JSON.stringify({ board: {
    id, key, public: true, visibility: 'public', buttons,
    grid: { rows: 1, columns: 2, order: [[1, 2]] }, ...overrides
  } }));
}

module('Unit | Utility | CoughDrop set', function(hooks) {
  setupTest(hooks);

  test('a shared child and a back link are fetched once, with private copies and media', async function(assert) {
    assert.expect(14);
    const calls = [];
    const counts = [];
    const request = async (url, options) => {
      calls.push(url);
      assert.strictEqual(options.credentials, 'omit');
      assert.strictEqual(options.redirect, 'error');
      assert.strictEqual(options.referrerPolicy, 'no-referrer');
      if (calls.length === 1) {
        return page('1_1', 'test/home', [{ key: 'test/food', id: '1_2' }, { key: 'test/food' }]);
      }
      if (calls.length > 2) { throw new Error('duplicate'); }
      return page('1_2', 'test/food', [{ id: '1_1' }], {
        image_urls: { a: 'https://example.com/test.png' }, sound_urls: { b: 'https://example.com/test.mp3' }
      });
    };
    const file = await collectSet(home + '/?ignore=me#test', { request, progress: n => counts.push(n) });
    assert.deepEqual(calls, ['https://app.mycoughdrop.com/api/v1/boards/test/home',
      'https://app.mycoughdrop.com/api/v1/boards/test/food']);
    assert.deepEqual(counts, [1, 2]);
    const bundle = JSON.parse(await file.text());
    assert.strictEqual(bundle.root, 'test/home');
    const boards = bundle.boards.map(entry => entry.data.board);
    assert.deepEqual(boards.map(board => board.public), [false, false]);
    assert.deepEqual(boards.map(board => board.visibility), ['private', 'private']);
    assert.strictEqual(boards[1].buttons[0].load_board.key, 'test/home');
    assert.strictEqual(boards[1].image_urls.a, 'https://example.com/test.png');
    assert.strictEqual(boards[1].sound_urls.b, 'https://example.com/test.mp3');
  });

  test('rejects unsafe URLs before issuing requests', async function(assert) {
    let requests = 0;
    const request = () => { requests++; };
    for (const input of ['http://app.mycoughdrop.com/test/home', 'https://mycoughdrop.com.example.com/a/b',
      'https://user@app.mycoughdrop.com/a/b', home + '/extra', home + '%2Fother', 'https://mycoughdrop.com/test']) {
      await assert.rejects(collectSet(input, { request }), /invalid/);
    }
    assert.strictEqual(requests, 0);
  });

  test('fails the whole collection on private, malformed, missing or mismatched linked boards', async function(assert) {
    for (const response of [page('1_2', 'test/food', [], { public: false }),
      page('1_2', 'test/food', [], { protected: true }), page('1_9', 'test/food'),
      page('1_2', 'test/food', [], { grid: null }), new Response('', { status: 403 }), new Response('<html>')]) {
      const request = async url => url.endsWith('/home') ?
        page('1_1', 'test/home', [{ key: 'test/food', id: '1_2' }]) : response;
      await assert.rejects(collectSet(home, { request }));
    }
  });

  test('counts a linked page only once when both its key and id are queued', async function(assert) {
    const links = Array.from({ length: 250 }, (_, i) => [{ key: 'test/b' + i }, { id: '1_' + i }]).flat();
    let calls = 0;
    const request = async url => {
      calls++;
      if (url.endsWith('/test/home')) { return page('1_999', 'test/home', links); }
      const n = url.split('/test/b')[1];
      return page('1_' + n, 'test/b' + n);
    };
    const result = JSON.parse(await (await collectSet(home, { request })).text());
    assert.strictEqual(calls, 251);
    assert.strictEqual(result.boards.length, 251);
  });

  test('bounds the graph and rejects unsafe links before more requests', async function(assert) {
    assert.expect(4);
    for (const links of [[{ key: '../other' }], Array.from({ length: 500 }, (_, i) => ({ key: 'test/b' + i }))]) {
      let calls = 0;
      const request = async () => { calls++; return page('1_1', 'test/home', links); };
      await assert.rejects(collectSet(home, { request }));
      assert.strictEqual(calls, 1);
    }
  });

  test('cancel during a request prevents upload even if the response arrives', async function(assert) {
    const controller = new AbortController();
    const request = async () => { controller.abort(); return page('1_1', 'test/home'); };
    await assert.rejects(collectSet(home, { request, signal: controller.signal }));
  });
});
