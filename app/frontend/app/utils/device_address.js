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

var ADDRESS_FIELDS = ['image', 'sound'];

/**
 * A copy of a button entry (a press object, or a sentence's button) with its picture and sound made shareable; a
 * field with nothing to share is left out. The entry itself is not changed. `persistence` defaults to
 * window.persistence, which services/persistence.js sets.
 */
export function without_device_addresses(entry, persistence) {
  if(!entry || typeof entry !== 'object') { return entry; }
  persistence = persistence || (typeof window !== 'undefined' && window.persistence) || null;
  var copy = null;
  ADDRESS_FIELDS.forEach(function(field) {
    if(!is_device_address(entry[field])) { return; }
    copy = copy || Object.assign({}, entry);
    var shared = shareable_address(entry[field], persistence);
    if(shared) { copy[field] = shared; } else { delete copy[field]; }
  });
  return copy || Object.assign({}, entry);
}
