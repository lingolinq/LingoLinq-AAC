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
 *
 * Only while offline (persistence.online === false). Online the given address plays, as it always has: a device copy
 * whose file is missing or stale would otherwise silence a sound the network can play, and the player has no
 * fallback to the remote address (review of #1422).
 */
export function device_sound_for(sound, button, persistence) {
  if(typeof sound !== 'string' || !sound) { return sound; }
  var online = persistence && (persistence.get ? persistence.get('online') : persistence.online);
  if(online !== false) { return sound; }
  var local = button && ((button.get && button.get('local_sound_url')) || button.local_sound_url);
  if(typeof local === 'string' && local && local !== sound) { return local; }
  var cache = persistence && persistence.url_cache;
  var uncache = persistence && persistence.url_uncache;
  if(cache && typeof cache[sound] === 'string' && cache[sound] && !(uncache && uncache[sound])) { return cache[sound]; }
  return sound;
}

/**
 * Gives a copy of a button (utils/edit_manager.js overlay_button_from, the swipe and inflection-grid clone) the
 * source button's device copy of its sound. The clone carries only ids and labels, and a `data:` copy cannot be
 * found again through persistence.url_cache, so without this a swipe offline on a device with no file storage
 * plays the remote address. Set after the clone is created, because its init (findContentLocally) may set
 * local_sound_url itself. Returns the clone.
 */
export function with_device_sound(clone, source) {
  var local = source && ((source.get && source.get('local_sound_url')) || source.local_sound_url);
  if(clone && typeof local === 'string' && local) {
    if(clone.set) { clone.set('local_sound_url', local); } else { clone.local_sound_url = local; }
  }
  return clone;
}
