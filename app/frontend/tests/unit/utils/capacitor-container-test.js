import { module, test } from 'qunit';
import { setupTest } from 'frontend/tests/helpers';
import capabilities from 'frontend/utils/capabilities';
import container from 'frontend/utils/capacitor_container';

/* SAVED MEDIA STILL LOADS AFTER AN iOS APP UPDATE (lingolinq_mobile #4).
 *
 * iOS can give the app a new data container on update, and saved pictures, sounds and JSON are stored
 * with their absolute location, container included. On a test iPhone (2026-11-23) all 1,035 rows
 * named an old container. Every stored location comes out of the device database, so the current
 * container is learned before that opens, and fix_url swaps it in.
 */
var OLD = 'F4C031B5-BEE5-4F41-8904-82AFFACFDC96';
var NOW = 'E23AA88A-80D5-4C7E-A081-205F64B4AE9A';
var file_in = function(id, dir) {
  return 'capacitor://localhost/_capacitor_file_/var/mobile/Containers/Data/Application/' + id + '/' + (dir || 'Library/NoCloud') + '/image/4478/44780000.two%20words.png.4478.png';
};

module('Unit | Utility | capacitor container', function(hooks) {
  setupTest(hooks); // setup_database reads the stashes service; without this it is an earlier test's, destroyed
  var saved = {};

  // A fake native Capacitor. getUri answers when the test calls answer() or fail().
  function install(platform) {
    var fake = { calls: [] };
    window.Capacitor = {
      isNativePlatform: function() { return true; },
      getPlatform: function() { return platform; },
      Plugins: { Filesystem: { getUri: function(opts) {
        fake.calls.push(opts);
        return new Promise(function(resolve, reject) {
          fake.answer = function() { resolve({ uri: 'file:///var/mobile/Containers/Data/Application/' + NOW + '/Library/NoCloud/image' }); };
          fake.fail = reject;
        });
      } } }
    };
    return fake;
  }

  hooks.beforeEach(function() {
    saved.Capacitor = Object.getOwnPropertyDescriptor(window, 'Capacitor');
    saved.resolver = Object.getOwnPropertyDescriptor(window, 'resolveLocalFileSystemURL');
    window.resolveLocalFileSystemURL = null;
    container.reset();
  });

  hooks.afterEach(function() {
    if(saved.Capacitor) { Object.defineProperty(window, 'Capacitor', saved.Capacitor); } else { delete window.Capacitor; }
    if(saved.resolver) { Object.defineProperty(window, 'resolveLocalFileSystemURL', saved.resolver); } else { delete window.resolveLocalFileSystemURL; }
    container.reset();
  });

  async function learn(fake) {
    var ready = new Promise(function(resolve) { container.before(resolve); });
    fake.answer();
    await ready;
  }

  test('a location saved in an earlier container points at the current one', async function(assert) {
    await learn(install('ios'));
    assert.strictEqual(capabilities.storage.fix_url(file_in(OLD)), file_in(NOW));
    assert.strictEqual(capabilities.storage.fix_url(file_in(OLD, 'Documents'), true), file_in(NOW, 'Documents'), 'media saved before NoCloud too');
    assert.strictEqual(capabilities.storage.fix_url(file_in(NOW)), file_in(NOW), 'already current');
    assert.strictEqual(capabilities.storage.fix_url('file:///var/mobile/Containers/Data/Application/' + OLD + '/Library/x.png'), 'file:///var/mobile/Containers/Data/Application/' + NOW + '/Library/x.png');
  });

  test('anything that is not a file in an app container is left alone', async function(assert) {
    assert.expect(6);
    await learn(install('ios'));
    ['https://www.example.com/Containers/Data/Application/' + OLD + '/x.png', 'data:image/png;base64,AAAA',
      '/avatars/avatar-1.png', 'capacitor://localhost/_capacitor_file_/data/user/0/app/files/x.png', undefined, null].forEach(function(url) {
      assert.strictEqual(capabilities.storage.fix_url(url), url);
    });
  });

  test('the app waits to know its container before going on, and asks for the no-cloud folder', async function(assert) {
    var fake = install('ios'), went_on = false;
    container.before(function() { went_on = true; });
    await Promise.resolve();
    assert.false(went_on, 'still waiting');
    assert.deepEqual(fake.calls, [{ path: 'image', directory: 'LIBRARY_NO_CLOUD' }]);
    fake.answer();
    await new Promise(function(resolve) { container.before(resolve); });
    assert.true(went_on);
    assert.strictEqual(fake.calls.length, 1, 'asked once');
  });

  test('a failed or missing answer does not stop the app', async function(assert) {
    var fake = install('ios');
    var ready = new Promise(function(resolve) { container.before(resolve); });
    fake.fail(new Error('no'));
    await ready;
    assert.strictEqual(capabilities.storage.fix_url(file_in(OLD)), file_in(OLD), 'unchanged');
    container.reset();
    container.wait = 5;
    install('ios');
    await new Promise(function(resolve) { container.before(resolve); });
    assert.strictEqual(capabilities.storage.fix_url(file_in(OLD)), file_in(OLD), 'unchanged when it never answers');
  });

  test('other platforms go on at once and change nothing', function(assert) {
    var fake = install('android'), went_on = 0;
    container.before(function() { went_on++; });
    assert.strictEqual(went_on, 1, 'Android: same tick');
    assert.deepEqual(fake.calls, []);
    delete window.Capacitor;
    container.before(function() { went_on++; });
    assert.strictEqual(went_on, 2, 'web: same tick');
    assert.strictEqual(capabilities.storage.fix_url(file_in(OLD)), file_in(OLD));
  });

  test('the device database is not opened until the container is known', async function(assert) {
    assert.expect(2);
    this.owner.lookup('service:stashes');
    var fake = install('ios'), opened = [], dbman = capabilities.dbman, db = capabilities.db, db_name = capabilities.db_name;
    var unavailable = capabilities.database_unavailable, give_up = function() { };
    capabilities.dbman = { dbversion: 1, setup_database: function(key) {
      opened.push(capabilities.storage.fix_url(file_in(OLD)));
      return { then: function(opened_ok, failed) { give_up = failed; } };
    } };
    var wait = capabilities.db_setup_wait;
    capabilities.db_setup_wait = 100000;
    try {
      capabilities.setup_database();
      await new Promise(function(resolve) { setTimeout(resolve, 50); });
      assert.deepEqual(opened, [], 'waiting');
      fake.answer();
      for(var i = 0; i < 100 && !opened.length; i++) { await new Promise(function(resolve) { setTimeout(resolve, 10); }); }
      assert.deepEqual(opened, [file_in(NOW)], 'opened, and the container was known by then');
    } finally {
      // Ends setup_database's watchdog, which would otherwise take the database from later tests.
      capabilities.database_unavailable = function() { };
      give_up({ error: 'test over' });
      capabilities.database_unavailable = unavailable;
      capabilities.dbman = dbman; capabilities.db = db; capabilities.db_name = db_name; capabilities.db_setup_wait = wait;
    }
  });
});
