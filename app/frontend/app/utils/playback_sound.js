/**
 * The address to PLAY a button's recorded sound from: the copy saved on this device when there is one, else the
 * address given. For playback only: the press object keeps the remote address, because it is the usage-log
 * entry (services/app-state.js activate_button logs it), and a device address, or a whole recording as a
 * `data:` URI, must not be logged.
 *
 * The device copy is either the button's `local_sound_url` (utils/button.js findContentLocally: a file address
 * from persistence.url_cache, or Sound.best_url, which is a `data:` URI on a device with no file storage) or
 * persistence.url_cache[sound] (services/persistence.js; never a `data:` URI). A `local_sound_url` equal to the
 * given address means nothing is saved, so the given address is kept.
 */
export function device_sound_for(sound, button, persistence) {
  if(typeof sound !== 'string' || !sound) { return sound; }
  var local = button && ((button.get && button.get('local_sound_url')) || button.local_sound_url);
  if(typeof local === 'string' && local && local !== sound) { return local; }
  var cache = persistence && persistence.url_cache;
  var uncache = persistence && persistence.url_uncache;
  if(cache && typeof cache[sound] === 'string' && cache[sound] && !(uncache && uncache[sound])) { return cache[sound]; }
  return sound;
}
