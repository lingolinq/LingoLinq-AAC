import { module, test } from 'qunit';
import { device_sound_for, with_device_sound } from 'frontend/utils/playback_sound';
import editManager from 'frontend/utils/edit_manager';
import EmberObject from '@ember/object';

module('Unit | Utility | playback_sound', function() {
  const remote = 'https://example.com/hello.mp3';
  const file = 'filesystem:http://localhost/persistent/sound/1/hello.mp3';
  // Offline is persistence.online === false (services/persistence.js); only then is the device copy chosen.
  const offline = (extra) => Object.assign({ online: false }, extra || {});

  test('offline, plays the button\'s device copy (a file address from url_cache, utils/button.js findContentLocally)', function(assert) {
    assert.strictEqual(device_sound_for(remote, { local_sound_url: file }, offline()), file);
  });

  test('offline, reads local_sound_url through get on an Ember button, and online through get on persistence', function(assert) {
    const button = { get: (key) => (key === 'local_sound_url' ? file : undefined) };
    assert.strictEqual(device_sound_for(remote, button, offline()), file);
    const ember_offline = { get: (key) => (key === 'online' ? false : undefined) };
    assert.strictEqual(device_sound_for(remote, button, ember_offline), file);
  });

  test('offline, plays a data: copy (Sound.best_url on a device with no file storage)', function(assert) {
    const data = 'data:audio/mpeg;base64,AAAA';
    assert.strictEqual(device_sound_for(remote, { local_sound_url: data }, offline()), data);
  });

  // Online the remote address keeps playing, as before: a device copy that is missing or stale must not silence a
  // sound that would play from the network (review of #1422).
  test('online, keeps the given address even when a device copy exists', function(assert) {
    assert.strictEqual(device_sound_for(remote, { local_sound_url: file }, { online: true, url_cache: { [remote]: file } }), remote);
    assert.strictEqual(device_sound_for(remote, { local_sound_url: file }, null), remote, 'no persistence: not known to be offline');
  });

  test('keeps the given address when local_sound_url is that same address (nothing saved)', function(assert) {
    assert.strictEqual(device_sound_for(remote, { local_sound_url: remote }, offline({ url_cache: {} })), remote);
  });

  test('offline, falls back to persistence.url_cache when the button has no local_sound_url', function(assert) {
    assert.strictEqual(device_sound_for(remote, {}, offline({ url_cache: { [remote]: file } })), file);
  });

  test('ignores a url_cache entry that is marked uncached', function(assert) {
    assert.strictEqual(device_sound_for(remote, {}, offline({ url_cache: { [remote]: file }, url_uncache: { [remote]: true } })), remote);
  });

  test('keeps the given address when nothing is saved, and passes through a missing sound', function(assert) {
    assert.strictEqual(device_sound_for(remote, { local_sound_url: null }, offline({ url_cache: {} })), remote);
    assert.strictEqual(device_sound_for(undefined, { local_sound_url: file }, offline()), undefined);
    assert.strictEqual(device_sound_for(remote, null, offline()), remote);
  });

  test('with_device_sound gives a clone the source button\'s device copy', function(assert) {
    const data = 'data:audio/mpeg;base64,AAAA';
    const clone = {};
    assert.strictEqual(with_device_sound(clone, { local_sound_url: data }), clone);
    assert.strictEqual(clone.local_sound_url, data);
    assert.strictEqual(with_device_sound({}, {}).local_sound_url, undefined, 'nothing to copy');
  });

  // Swipe and inflection-grid presses speak through this clone (controllers/application.js
  // _activateButtonWithOptions, utils/edit_manager.js inflection select). A data: copy (no file storage) is not in
  // persistence.url_cache, so the clone must carry it or the press plays the remote address offline.
  // A plain object stands in for utils/button.js: a real Button's init runs findContentLocally, whose sound lookup
  // reads the data store after the test ends (caught by tests/helpers/leak-check.js).
  test('overlay_button_from keeps the device copy of the sound', function(assert) {
    assert.expect(2);
    const saved = editManager.Button;
    editManager.Button = EmberObject;
    try {
      const data = 'data:audio/mpeg;base64,AAAA';
      const source = EmberObject.create({ id: '1_5', label: 'walk', sound_id: '1_9', local_sound_url: data });
      const overlay = editManager.overlay_button_from(source);
      assert.true(overlay.get('overlay'), 'it is the overlay clone');
      assert.strictEqual(overlay.get('local_sound_url'), data);
    } finally {
      editManager.Button = saved;
    }
  });
});
