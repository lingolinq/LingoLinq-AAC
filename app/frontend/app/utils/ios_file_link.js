// On iOS, persistence encodes once more the link of a cached file whose name kept a '%' (find and prime_caches in
// services/persistence.js and utils/persistence.js). A Capacitor file link is already encoded: the shell builds it
// from the URI the OS returns (lingolinq_mobile www/filesystem_bridge.js, getUri then Capacitor.convertFileSrc), so a
// '%' in the name is already '%25' there and encoding it again names a file that does not exist (measured on an
// iPhone, 2026-12-28). Any other link is encoded as before.
export default function encode_ios_file_link(local_url) {
  if(typeof local_url == 'string' && local_url.indexOf('/_capacitor_file_/') != -1) {
    return local_url;
  }
  return encodeURI(local_url);
}
