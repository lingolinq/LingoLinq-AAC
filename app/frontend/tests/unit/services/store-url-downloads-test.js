import { module, test } from 'qunit';
import RSVP from 'rsvp';
import { settled } from '@ember/test-helpers';
import { set } from '@ember/object';
import { setupTest } from 'frontend/tests/helpers';
import PersistenceService from 'frontend/services/persistence';
import persistence from 'frontend/utils/persistence';
import capabilities from 'frontend/utils/capabilities';
import lingoLinqExtras from 'frontend/utils/extras';
import { persistenceTarget } from 'frontend/tests/helpers/persistence-stub';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';

/* Picture and sound downloads through the service (utils/picture_downloads.js; docs/task-management/
 * 2026-12-11_sync-picture-downloads.md). */

// store_url keeps its queue on the service CLASS, as store-url-queue-test.js explains.
var STATICS = ['urls_to_store', 'storing_urls', 'storing_url_watchers'];

module('Unit | Service | store_url downloads at once', function(hooks) {
  var saved = null;
  var fake = null;
  hooks.beforeEach(function() {
    saved = {};
    STATICS.forEach(function(k) { saved[k] = Object.getOwnPropertyDescriptor(PersistenceService, k); delete PersistenceService[k]; });
    fake = {
      downloads: [],
      get: function() { return undefined; },
      normalize_url: function(url) { return url.replace(/[?&]user_token=[\w-]+$/, ''); },
      store_url_now: function(url, type) { var d = RSVP.defer(); this.downloads.push({ url: url, type: type, defer: d }); return d.promise; }
    };
    stub(window, 'persistence', fake);
  });
  hooks.afterEach(async function() {
    while(fake.downloads.some(function(d) { return !d.finished; })) { finish(); await settled(); }
    restoreStubs();
    STATICS.forEach(function(k) { delete PersistenceService[k]; if(saved[k]) { Object.defineProperty(PersistenceService, k, saved[k]); } });
  });
  function store(url, type, encryption) {
    var state = {};
    PersistenceService.proto().store_url.call(fake, url, type || 'image', encryption || false, false).then(function(r) { state.value = r; }, function(e) { state.error = e; });
    return state;
  }
  function finish() { fake.downloads.forEach(function(d) { if(!d.finished) { d.finished = true; d.defer.resolve({}); } }); }
  function on(mobile, system, installed) {
    stub(capabilities, 'mobile', mobile);
    stub(capabilities, 'system', system);
    stub(capabilities, 'installed_app', installed);
  }

  [
    ['a desktop browser', [false, 'Windows', false], 6],
    ['the desktop app', [false, 'Windows', true], 3],
    ['an Android browser', [true, 'Android', false], 3],
    ['the Android app', [true, 'Android', true], 1],
    ['an iPhone', [true, 'iOS', false], 2],
    ['an iPad that reports a Mac', [true, 'Mac', false], 2]
  ].forEach(function(row) {
    test(row[0] + ' downloads ' + row[2] + ' at once', function(assert) {
      on.apply(null, row[1]);
      for(var idx = 0; idx < 10; idx++) { store('https://example.com/' + idx + '.png'); }
      assert.strictEqual(fake.downloads.length, row[2]);
    });
  });

  test('a picture asked for three times at once is saved once, and every caller gets the answer', async function(assert) {
    on(false, 'Windows', false);
    var url = 'https://example.com/shared.png';
    var asks = [store(url), store(url + '?user_token=abc'), store(url)];
    assert.strictEqual(fake.downloads.length, 1);
    fake.downloads[0].finished = true;
    fake.downloads[0].defer.resolve({ url: url });
    await settled();
    assert.deepEqual(asks.map(function(a) { return a.value && a.value.url; }), [url, url, url]);
    store(url);
    assert.strictEqual(fake.downloads.length, 2, 'a later request is a download of its own');
  });

  test('a failed save reaches every caller, the queue goes on, and a later request tries again', async function(assert) {
    on(false, 'Windows', false);
    var url = 'https://example.com/shared.png';
    var asks = [];
    for(var idx = 0; idx < 6; idx++) { asks.push(store(url)); } // every slot is waiting on one save
    var next = store('https://example.com/next.png');
    fake.downloads[0].finished = true;
    fake.downloads[0].defer.reject({ error: 'no' });
    await settled();
    assert.ok(asks.every(function(a) { return a.error && a.error.error === 'no'; }));
    assert.strictEqual(fake.downloads[1].url, 'https://example.com/next.png');
    finish();
    await settled();
    assert.ok(next.value);
    store(url);
    assert.strictEqual(fake.downloads.length, 3);
  });

  test('button sets, and a picture and a sound at one address, are never joined', function(assert) {
    on(false, 'Windows', false);
    store('https://example.com/set.json', 'json', { iv: 'a' });
    store('https://example.com/set.json', 'json', { iv: 'b' });
    store('https://example.com/thing', 'image');
    store('https://example.com/thing', 'sound');
    assert.strictEqual(fake.downloads.length, 4);
  });
});

module('Unit | Service | store_url_now downloads', function(hooks) {
  setupTest(hooks);
  hooks.beforeEach(function() {
    var target = this.target = persistenceTarget();
    var ctx = this;
    this.prior = {
      find: target.find, ajax: target.ajax, store: target.store, local_system: target.get('local_system'),
      url_cache: target.url_cache, url_uncache: target.url_uncache, ready: lingoLinqExtras.get('ready'),
      window_ready: window.lingoLinqExtras && window.lingoLinqExtras.ready, proxy_key: window.symbol_proxy_key
    };
    this.stashes = this.owner.lookup('service:stashes');
    this.prior.auth_settings = this.stashes.get('auth_settings');
    lingoLinqExtras.set('ready', true);
    if(window.lingoLinqExtras) { set(window.lingoLinqExtras, 'ready', true); }
    this.stashes.set('auth_settings', {});
    target.set('local_system', { available: true, allowed: true });
    window.symbol_proxy_key = null;
    target.url_cache = {};
    target.url_uncache = {};
    target.find = function() { return RSVP.reject({ error: 'url not in storage' }); };
    target.store = function(store, obj) { return RSVP.resolve(obj); };
    this.asked = [];
    target.ajax = function(path) { var d = RSVP.defer(); ctx.asked.push({ path: path, d: d }); return d.promise; };
    this.files = [];
    stub(capabilities.storage, 'remove_file', function() { return RSVP.resolve(); });
    stub(capabilities.storage, 'write_file', function(type, filename) { ctx.files.push(filename); return RSVP.resolve('file:///pictures/' + filename); });
    stub(capabilities, 'mobile', false);
    stub(capabilities, 'system', 'Windows');
    stub(capabilities, 'installed_app', false);
  });
  hooks.afterEach(async function() {
    while(this.asked.some(function(a) { return !a.done; })) { answer(this); await settled(); }
    restoreStubs();
    var target = this.target;
    target.find = this.prior.find;
    target.ajax = this.prior.ajax;
    target.store = this.prior.store;
    target.set('local_system', this.prior.local_system);
    target.url_cache = this.prior.url_cache;
    target.url_uncache = this.prior.url_uncache;
    lingoLinqExtras.set('ready', this.prior.ready);
    if(window.lingoLinqExtras) { set(window.lingoLinqExtras, 'ready', this.prior.window_ready); }
    window.symbol_proxy_key = this.prior.proxy_key;
    this.stashes.set('auth_settings', this.prior.auth_settings);
  });
  function answer(ctx) {
    ctx.asked.forEach(function(a) { if(!a.done) { a.done = true; a.d.resolve({ content_type: 'image/png', data: 'data:image/png;base64,iVBORw0KGgo=' }); } });
  }

  test('two pictures whose addresses differ only in digit order are saved as two files', async function(assert) {
    var base = 'https://example.com/pictures/a-very-long-folder-name-38-';
    var saves = [persistence.store_url_now(base + '23.png', 'image'), persistence.store_url_now(base + '32.png', 'image')];
    await settled();
    answer(this);
    var rows = await RSVP.all(saves);
    assert.strictEqual(this.files.length, 2);
    assert.notStrictEqual(this.files[0], this.files[1], 'two files');
    assert.notStrictEqual(rows[0].local_filename, rows[1].local_filename, 'each row names its own');
    assert.strictEqual(this.files[0].substring(0, 4), this.files[1].substring(0, 4), 'the sub-folder rule (the first four characters) is unchanged');
  });

  test('pictures our own server has to fetch stay at three at once on a desktop', async function(assert) {
    var saves = [];
    for(var idx = 0; idx < 5; idx++) { saves.push(persistence.store_url_now('https://example.com/outside/' + idx + '.png', 'image')); }
    var ends = RSVP.allSettled(saves); // observed from the start: one of them fails below
    await settled();
    assert.strictEqual(this.asked.length, 3, 'three requests to our proxy');
    this.asked[0].done = true;
    this.asked[0].d.reject({ error: 'failed' });
    await settled();
    assert.strictEqual(this.asked.length, 4, 'a failure frees its place');
    answer(this);
    await settled();
    answer(this);
    await ends;
    assert.strictEqual(this.asked.length, 5);
  });

  test('protected pictures, which our own server sends, stay at three at once too', async function(assert) {
    assert.expect(2);
    var Xhr = window.XMLHttpRequest;
    var sent = [];
    window.XMLHttpRequest = function() {
      var on = {};
      var xhr = { addEventListener: function(name, fn) { on[name] = fn; }, open: function() {}, send: function() { sent.push({ fail: function() { on.error({}); } }); } };
      return xhr;
    };
    try {
      for(var idx = 0; idx < 5; idx++) { persistence.store_url_now('https://app.example.com/api/v1/users/bob/protected_image/lessonpix/' + idx, 'image').then(null, function() {}); }
      await settled();
      assert.strictEqual(sent.length, 3);
      sent[0].fail();
      await settled();
      assert.strictEqual(sent.length, 4, 'the next one starts when one ends');
      sent.slice(1).forEach(function(s) { s.fail(); });
      await settled();
      sent.slice(4).forEach(function(s) { s.fail(); });
      await settled();
    } finally {
      window.XMLHttpRequest = Xhr;
    }
  });
});
