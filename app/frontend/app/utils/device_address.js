/**
 * Addresses of copies saved on this device, and how to keep them out of anything that leaves it (the usage log,
 * a shared sentence, a live update to the people following a communicator).
 *
 * persistence.find_url (services/persistence.js) hands back either capabilities.storage.fix_url(local_url) (a file,
 * cdvfile, filesystem, Capacitor or local-filesystem address) or, on a device with no file storage, the stored
 * data: URI, so a whole picture or recording. The sentence box and the press object keep these, since they draw
 * and play from them; only the copies that leave the device are cleaned.
 *
 * Not LingoLinq.remote_url (app.js): it treats every http://localhost address as local, which would also strip
 * dev's own http://localhost:5000 addresses.
 */
var DEVICE_SCHEME = /^(data|blob|file|cdvfile|filesystem|capacitor|ionic):/i;
var DEVICE_LOCALHOST = /^https?:\/\/localhost(:\d+)?\/(_capacitor_file_|local-filesystem)\//i;

export function is_device_address(url) {
  return typeof url === 'string' && (DEVICE_SCHEME.test(url) || DEVICE_LOCALHOST.test(url));
}

/**
 * The address to share for `url`: unchanged when it is not a device address; otherwise the remote address whose
 * device copy it is (persistence.url_cache maps remote to device addresses, never to a data: URI); otherwise null.
 */
export function shareable_address(url, persistence) {
  if(!is_device_address(url)) { return url; }
  var cache = (persistence && persistence.url_cache) || {};
  for(var remote in cache) {
    if(cache[remote] === url && !is_device_address(remote)) { return remote; }
  }
  return null;
}

var ADDRESS_FIELDS = ['image', 'sound', 'suggestion_image'];
// The online address a sentence entry keeps beside its device copy (utils/utterance.js add_button). It is shared in
// place of a device copy, which matters most for a data: copy: url_cache never maps one back.
export var REMOTE_FIELDS = { image: 'remote_image', sound: 'remote_sound' };
// Entries nest earlier entries: a modifier's additions, and the words an auto-substitution replaced.
var NESTED_LISTS = ['modifications', 'pre_substitution'];

/**
 * A copy of a button entry (a press object, or a sentence's button, with its nested entries) whose pictures and sounds
 * are shareable: a device copy becomes the entry's remote_image / remote_sound, else its url_cache remote address,
 * else it is left out. The remote_* fields themselves never leave the device. The entry itself is not changed.
 * `persistence` defaults to window.persistence, which services/persistence.js sets.
 */
export function without_device_addresses(entry, persistence) {
  if(!entry || typeof entry !== 'object') { return entry; }
  persistence = persistence || (typeof window !== 'undefined' && window.persistence) || null;
  var copy = Object.assign({}, entry);
  ADDRESS_FIELDS.forEach(function(field) {
    var remote = REMOTE_FIELDS[field] && entry[REMOTE_FIELDS[field]];
    if(REMOTE_FIELDS[field]) { delete copy[REMOTE_FIELDS[field]]; }
    if(!is_device_address(entry[field])) { return; }
    var shared = (typeof remote === 'string' && remote && !is_device_address(remote)) ? remote : shareable_address(entry[field], persistence);
    if(shared) { copy[field] = shared; } else { delete copy[field]; }
  });
  NESTED_LISTS.forEach(function(list) {
    if(Array.isArray(entry[list])) {
      copy[list] = entry[list].map(function(nested) { return without_device_addresses(nested, persistence); });
    }
  });
  return copy;
}
