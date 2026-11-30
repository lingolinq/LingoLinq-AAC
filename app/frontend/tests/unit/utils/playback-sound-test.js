import { module, test } from 'qunit';
import { device_sound_for } from 'frontend/utils/playback_sound';

module('Unit | Utility | playback_sound', function() {
  const remote = 'https://example.com/hello.mp3';
  const file = 'filesystem:http://localhost/persistent/sound/1/hello.mp3';

  test('plays the button\'s device copy (a file address from url_cache, utils/button.js findContentLocally)', function(assert) {
    assert.strictEqual(device_sound_for(remote, { local_sound_url: file }, null), file);
  });

  test('reads local_sound_url through get on an Ember button', function(assert) {
    const button = { get: (key) => (key === 'local_sound_url' ? file : undefined) };
    assert.strictEqual(device_sound_for(remote, button, null), file);
  });

  test('plays a data: copy (Sound.best_url on a device with no file storage)', function(assert) {
    const data = 'data:audio/mpeg;base64,AAAA';
    assert.strictEqual(device_sound_for(remote, { local_sound_url: data }, null), data);
  });

  test('keeps the given address when local_sound_url is that same address (nothing saved)', function(assert) {
    assert.strictEqual(device_sound_for(remote, { local_sound_url: remote }, { url_cache: {} }), remote);
  });

  test('falls back to persistence.url_cache when the button has no local_sound_url', function(assert) {
    assert.strictEqual(device_sound_for(remote, {}, { url_cache: { [remote]: file } }), file);
  });

  test('ignores a url_cache entry that is marked uncached', function(assert) {
    assert.strictEqual(device_sound_for(remote, {}, { url_cache: { [remote]: file }, url_uncache: { [remote]: true } }), remote);
  });

  test('keeps the given address when nothing is saved, and passes through a missing sound', function(assert) {
    assert.strictEqual(device_sound_for(remote, { local_sound_url: null }, { url_cache: {} }), remote);
    assert.strictEqual(device_sound_for(undefined, { local_sound_url: file }, null), undefined);
    assert.strictEqual(device_sound_for(remote, null, null), remote);
  });
});
