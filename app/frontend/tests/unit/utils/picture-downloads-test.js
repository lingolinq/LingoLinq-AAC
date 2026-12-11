import { module, test } from 'qunit';
import RSVP from 'rsvp';
import { picture_slots, server_slots, url_fingerprint, through_server, is_server_picture } from 'frontend/utils/picture_downloads';

/* The rules in utils/picture_downloads.js on their own. store-url-downloads-test.js covers them through the service's
 * store_url and store_url_now. */
module('Unit | Utility | picture downloads', function() {
  function settle() { return new RSVP.Promise(function(resolve) { setTimeout(resolve, 0); }); }

  test('downloads at once: more in a browser, unchanged in the installed apps and on iOS', function(assert) {
    var rows = [
      // name, capabilities, downloads at once, of them through our server
      ['desktop browser', { mobile: false, system: 'Windows' }, 6, 3],
      ['desktop app', { mobile: false, system: 'Windows', installed_app: true }, 3, 3],
      ['Android browser', { mobile: true, system: 'Android' }, 3, 1],
      ['Android app', { mobile: true, system: 'Android', installed_app: true }, 1, 1],
      ['iPhone browser', { mobile: true, system: 'iOS' }, 2, 2],
      ['iPhone app', { mobile: true, system: 'iOS', installed_app: true }, 2, 2],
      ['iPad, which reports a Mac', { mobile: true, system: 'Mac' }, 2, 2]
    ];
    assert.expect(rows.length * 2);
    rows.forEach(function(row) {
      assert.strictEqual(picture_slots(row[1]), row[2], row[0]);
      assert.strictEqual(server_slots(row[1]), row[3], row[0] + ', through our server');
    });
  });

  test('addresses that differ only in the order of their characters get different fingerprints', function(assert) {
    var host = 'https://example.com/pictures/';
    var list = [host + 'a-very-long-folder-name-38-23.png', host + 'a-very-long-folder-name-38-32.png', 'https://example.com/ab/x.png', 'https://example.com/ba/x.png'];
    var prints = list.map(url_fingerprint);
    assert.strictEqual(new Set(prints).size, 4);
    assert.deepEqual(list.map(url_fingerprint), prints, 'the same address always gives the same one');
    assert.ok(prints.every(function(p) { return /^[0-9a-z]+$/.test(p); }), 'safe in a file name and an address');
  });

  test('no two of 50,000 similar addresses share a fingerprint', function(assert) {
    var seen = new Set();
    for(var idx = 0; idx < 50000; idx++) { seen.add(url_fingerprint('https://example.com/libraries/set/word-' + idx + '.png')); }
    assert.strictEqual(seen.size, 50000);
  });

  test('our server gets at most the limit at once, and a place is freed by a failure too', async function(assert) {
    var owner = {}, started = [];
    var ask = function(n) { return through_server(owner, 2, function() { var d = RSVP.defer(); started.push({ n: n, d: d }); return d.promise; }); };
    var all = RSVP.allSettled([1, 2, 3, 4].map(ask)); // observed from the start: one of them fails below
    assert.deepEqual(started.map(function(s) { return s.n; }), [1, 2], 'two at once, started right away');
    started[0].d.reject({ error: 'failed' });
    await settle();
    assert.deepEqual(started.map(function(s) { return s.n; }), [1, 2, 3], 'the failure let the next one start');
    started[1].d.resolve('two'); started[2].d.resolve('three');
    await settle();
    started[3].d.resolve('four');
    var ends = await all;
    assert.deepEqual(ends.map(function(e) { return e.state === 'rejected' ? e.reason.error : e.value; }), ['failed', 'two', 'three', 'four'], 'each caller gets its own answer');
  });

  test('a download that throws as it starts does not keep its place', async function(assert) {
    var owner = {};
    var first = through_server(owner, 1, function() { throw { error: 'broken' }; });
    var second = through_server(owner, 1, function() { return RSVP.resolve('ok'); });
    var ends = await RSVP.allSettled([first, second]);
    assert.strictEqual(ends[0].reason.error, 'broken');
    assert.strictEqual(ends[1].value, 'ok');
  });

  test('a protected picture is one our server sends; an uploaded one is not', function(assert) {
    assert.true(is_server_picture('https://app.example.com/api/v1/users/bob/protected_image/lessonpix/12?user_token=x'));
    assert.false(is_server_picture('https://d34sa6lc5jfe66.cloudfront.net/images/1/2.png'));
  });
});
