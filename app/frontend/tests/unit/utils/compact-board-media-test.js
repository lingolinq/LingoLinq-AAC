import { module, test } from 'qunit';
import { collectSet } from 'frontend/utils/coughdrop_set';

import boardImportNotice from 'frontend/utils/board_import_notice';

const site = 'https://app.mycoughdrop.com';
const home = site + '/test/home';
const free = 'https://example.com/free.png';
const paid = 'https://example.com/paid.png';

function page(id, key, ids) {
  return { board: { id, key, public: true, protected_settings: { media: true },
    buttons: ids.map((image_id, i) => ({ id: i + 1, label: 'Open', image_id })),
    grid: { order: [[1, 2]] }, image_urls: Object.fromEntries(ids.map(i => [i, i === '1_1' ? free : paid])) } };
}

module('Unit | Utility | Compact board media', function() {
  test('reports both skipped boards and fallback buttons without showing a warning on a complete copy', function(assert) {
    assert.strictEqual(boardImportNotice({}), '');
    const warning = boardImportNotice({ media_fallback_buttons: 2, skipped_protected: 1 }, 1);
    assert.true(warning.includes('protected boards (2)'));
    assert.true(warning.includes('Check 2 buttons'));
    assert.true(boardImportNotice({ media_fallback_buttons: 1 }).includes('Check 1 button.'));
  });

  test('a mixed public link keeps verified free art, skips paid assets and never asks for credentials', async function(assert) {
    assert.expect(12);
    const calls = [];
    const board = page('1_10', 'test/home', ['1_1', '1_2']);
    board.images = [{ id: '1_1' }];
    board.board.buttons[0].sound_id = '1_1';
    board.board.sound_urls = { '1_1': 'https://example.com/paid.mp3' };
    const request = async (url, options) => {
      calls.push(url);
      assert.strictEqual(options.credentials, 'omit');
      assert.strictEqual(options.redirect, 'error');
      const response = url.endsWith('/test/home') ? board :
        url.endsWith('/images/1_1') ? { image: { id: '1_1', protected: false, url: free, note: 'omit-me' } } :
        url.endsWith('/sounds/1_1') ? { sound: { id: '1_1', protected: true } } :
        { image: { id: '1_2', protected: true, protected_source: 'pcs', url: paid } };
      return new Response(JSON.stringify(response));
    };
    const text = await (await collectSet(home, { request })).text();
    assert.true(text.includes(free));
    assert.false(/paid|omit-me/.test(text));
    assert.false(JSON.parse(text).boards[0].data.images.find(i => i.id === '1_1').protected);
    assert.deepEqual(calls.sort(), ['boards/test/home', 'images/1_1', 'images/1_2', 'sounds/1_1'].map(p => site + '/api/v1/' + p));
  });

  test('a denial stops fresh lookups but later pages still get cached art', async function(assert) {
    const root = page('1_10', 'test/home', ['1_1', '1_2']);
    root.board.buttons[0].load_board = { key: 'test/child' };
    const child = page('1_11', 'test/child', ['1_3', '1_4', '1_1']);
    const requests = [];
    const request = async url => {
      requests.push(url);
      if (url.endsWith('/1_2')) { return new Response('', { status: 403 }); }
      return new Response(JSON.stringify(url.endsWith('/home') ? root : url.endsWith('/child') ? child :
        { image: { id: '1_1', protected: false, url: free } }));
    };
    const boards = JSON.parse(await (await collectSet(home, { request })).text()).boards;
    assert.strictEqual(boards[1].data.board.image_urls['1_1'], free);
    assert.strictEqual(requests.length, 4);
    assert.false(JSON.stringify(boards).includes(paid));
  });

  test('a different URL, a fallback or a protected root cannot authorize an original', async function(assert) {
    assert.expect(4);
    for (const extra of [{ url: free }, { fallback: true }]) {
      const request = async url => new Response(JSON.stringify(url.endsWith('/home') ?
        page('1_10', 'test/home', ['1_2']) : { image: { id: '1_2', protected: false, url: paid, ...extra } }));
      assert.false((await (await collectSet(home, { request })).text()).includes(paid));
    }
    const root = page('1_10', 'test/home', ['1_1']);
    root.board.protected_settings.vocabulary = true;
    let calls = 0;
    await assert.rejects(collectSet(home, { request: async () => { calls++; return new Response(JSON.stringify(root)); } }), /protected/);
    assert.strictEqual(calls, 1);
  });
});
