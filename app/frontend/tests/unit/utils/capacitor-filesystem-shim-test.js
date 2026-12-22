import { module, test } from 'qunit';
import { installCapacitorFilesystemShim } from 'frontend/utils/capacitor_filesystem_shim';

/* THE BACKUP FILESYSTEM SHIM WRITES WHERE iCLOUD DOES NOT BACK UP (lingolinq_mobile #4).
 *
 * Offline pictures and sounds can hold children's and patients' recordings. The shell's bridge
 * (lingolinq_mobile www/filesystem_bridge.js, PR #8) keeps them in Capacitor's LIBRARY_NO_CLOUD
 * directory, which iOS excludes from iCloud backup. This backup shim installs only when the shell's
 * bridge is missing, and it used DATA, which on iOS is the Documents folder that iCloud backs up.
 * Every Filesystem call the shim makes must name LIBRARY_NO_CLOUD.
 */
module('Unit | Utility | capacitor filesystem shim', function(hooks) {
  var saved = {};

  // A fake native Capacitor whose Filesystem plugin records every call and succeeds.
  function install() {
    var calls = [];
    function record(name, result) {
      return function(opts) {
        calls.push({ name: name, directory: opts && opts.directory });
        return Promise.resolve(result);
      };
    }
    var fakePlugin = {
      mkdir: record('mkdir', {}),
      stat: record('stat', { size: 1, mtime: 1 }),
      getUri: record('getUri', { uri: 'file:///fake' }),
      writeFile: record('writeFile', {}),
      readFile: record('readFile', { data: '' }),
      deleteFile: record('deleteFile', {}),
      readdir: record('readdir', { files: [] })
    };
    window.Capacitor = { isNativePlatform: function() { return true; }, Plugins: { Filesystem: fakePlugin } };
    if(!installCapacitorFilesystemShim()) { throw new Error('the shim did not install'); }
    return calls;
  }

  hooks.beforeEach(function() {
    saved.Capacitor = Object.getOwnPropertyDescriptor(window, 'Capacitor');
    saved.file_storage = Object.getOwnPropertyDescriptor(window, 'file_storage');
    delete window.file_storage;
  });

  hooks.afterEach(function() {
    // Put window back exactly as it was: these are own properties the test created.
    ['Capacitor', 'file_storage'].forEach(function(name) {
      if(saved[name]) { Object.defineProperty(window, name, saved[name]); } else { delete window[name]; }
    });
  });

  test('every file operation uses the no-cloud directory', async function(assert) {
    var calls = install();
    var root = await new Promise(function(resolve, reject) { window.file_storage.root(resolve, reject); });
    var dir = await new Promise(function(resolve, reject) { root.getDirectory('image', { create: true }, resolve, reject); });
    var file = await new Promise(function(resolve, reject) { dir.getFile('a.png', { create: true }, resolve, reject); });
    var writer = await new Promise(function(resolve, reject) { file.createWriter(resolve, reject); });
    await new Promise(function(resolve, reject) {
      writer.onwriteend = resolve;
      writer.onerror = reject;
      writer.write('picture');
    });
    await new Promise(function(resolve, reject) { file.file(resolve, reject); });
    await new Promise(function(resolve, reject) { file.getMetadata(resolve, reject); });
    await new Promise(function(resolve, reject) { dir.createReader().readEntries(resolve, reject); });
    var existing = await new Promise(function(resolve, reject) { dir.getFile('a.png', {}, resolve, reject); });
    await new Promise(function(resolve, reject) { existing.remove(resolve, reject); });

    var names = calls.map(function(c) { return c.name; });
    var unexercised = ['mkdir', 'stat', 'getUri', 'writeFile', 'readFile', 'readdir', 'deleteFile'].filter(function(name) {
      return names.indexOf(name) === -1;
    });
    assert.deepEqual(unexercised, [], 'every Filesystem call the shim makes was exercised');
    var elsewhere = calls.filter(function(c) { return c.directory !== 'LIBRARY_NO_CLOUD'; });
    assert.deepEqual(elsewhere, [], 'no call names another directory');
  });
});
