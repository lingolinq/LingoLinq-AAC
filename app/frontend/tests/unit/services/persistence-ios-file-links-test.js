import { module, test } from 'qunit';
import { settled } from '@ember/test-helpers';
import RSVP from 'rsvp';
import { setupTest } from 'frontend/tests/helpers';
import { stub, restoreStubs } from 'frontend/tests/helpers/jasmine';
import lingoLinqExtras from 'frontend/utils/extras';
import capabilities from 'frontend/utils/capabilities';
import persistence from 'frontend/utils/persistence';

/* Cached pictures and sounds whose file name keeps a '%' (the name is built after decodeURIComponent,
 * services/persistence.js store_url, so only a '%25' in the address leaves one). On iOS, find('dataCache') and
 * prime_caches encode such a file's link once more before using it. A Capacitor file link is already encoded by the
 * shell (lingolinq_mobile www/filesystem_bridge.js: getUri, then Capacitor.convertFileSrc), so encoding it again
 * breaks it. Measured on an iPhone 18 Pro Max, 2026-12-28: '.../probe%2520pct.png' loads, '.../probe%252520pct.png'
 * does not. Both copies are covered: the service, and the class in utils/persistence.js, whose default export
 * forwards to window.persistence, so its own code is tested on an instance of its class. */
var CONTAINER = 'capacitor://localhost/_capacitor_file_/var/mobile/Containers/Data/Application/BEE83CFE-21C9-479B-8852-7600E9758AAE/Library/NoCloud';
var CAPACITOR_LINK = CONTAINER + '/image/4478/44780000.probe%2520pct.png.4478-ab12.png';
var CORDOVA_LINK = 'file:///var/mobile/Containers/Data/Application/1/Library/NoCloud/image/4478/44780000.probe%20pct.png.4478-ab12.png';
var NAME = '44780000.probe%20pct.png.4478-ab12.png';
var REMOTE = 'https://example.com/pictures/probe%2520pct.png';

var current_link = null;

function rows(local_url) {
  return [{ data: { raw: { url: REMOTE, type: 'image', local_filename: NAME, local_url: local_url } } }];
}

module('Unit | Service | persistence iOS file links', function(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function() {
    this.savedCaps = { system: capabilities.system, installed_app: capabilities.installed_app };
    this.savedWindowPersistence = window.persistence;
    this.savedExtras = window.lingoLinqExtras;
    this.savedReady = lingoLinqExtras.get('ready');
    window.lingoLinqExtras = lingoLinqExtras;
    lingoLinqExtras.set('ready', true);
    Object.assign(capabilities, { system: 'iOS', installed_app: true });
    var stashesService = this.owner.lookup('service:stashes');
    stub(stashesService, 'get', function(key) { return key == 'auth_settings' ? {} : null; });
    current_link = null;
    stub(lingoLinqExtras.storage, 'find', function(store, key) {
      if(store == 'dataCache' && key == REMOTE) { return RSVP.resolve(rows(current_link)[0].data); }
      return RSVP.reject({ error: 'no record found' });
    });
    stub(lingoLinqExtras.storage, 'find_all', function(store) {
      return store == 'dataCache' ? RSVP.resolve(rows(current_link)) : RSVP.reject({ error: 'none' });
    });
    this.service = this.owner.lookup('service:persistence');
    // The class in utils/persistence.js: with window.persistence cleared, the default export's Proxy falls back to
    // its own object (utils/persistence.js persistenceProxy), whose constructor is that class
    var live = window.persistence;
    window.persistence = null;
    var inst = persistence.constructor.create();
    window.persistence = live;
    inst.stashes = { get: function(key) { return key == 'auth_settings' ? {} : null; } };
    this.utilsCopy = inst;
    this.targets = [['service', this.service], ['utils/persistence.js', inst]];
  });

  hooks.afterEach(async function() {
    await settled();
    restoreStubs();
    Object.assign(capabilities, this.savedCaps);
    lingoLinqExtras.set('ready', this.savedReady);
    window.lingoLinqExtras = this.savedExtras;
    window.persistence = this.savedWindowPersistence;
  });

  var findLink = async function(target, local_url) {
    target.important_ids = [];
    target.known_missing = {};
    current_link = local_url;
    var record = await target.find('dataCache', REMOTE);
    return record.local_url;
  };

  var primedLink = async function(target, local_url) {
    target.set('local_system', { available: true, allowed: true });
    target.url_cache = {};
    target.url_uncache = {};
    current_link = local_url;
    await target.prime_caches(false);
    return target.url_cache[REMOTE];
  };

  test('find keeps a Capacitor link as the shell stored it', async function(assert) {
    assert.expect(2);
    for(var [label, target] of this.targets) {
      assert.strictEqual(await findLink(target, CAPACITOR_LINK), CAPACITOR_LINK, label);
    }
  });

  test('prime_caches keeps a Capacitor link as the shell stored it', async function(assert) {
    assert.expect(2);
    for(var [label, target] of this.targets) {
      assert.strictEqual(await primedLink(target, CAPACITOR_LINK), capabilities.storage.fix_url(CAPACITOR_LINK), label);
    }
  });

  test('a Cordova file link is still encoded once more, as before', async function(assert) {
    assert.expect(4);
    for(var [label, target] of this.targets) {
      assert.strictEqual(await findLink(target, CORDOVA_LINK), encodeURI(CORDOVA_LINK), label + ': find');
      assert.strictEqual(await primedLink(target, CORDOVA_LINK), capabilities.storage.fix_url(encodeURI(CORDOVA_LINK)), label + ': prime_caches');
    }
  });
});
