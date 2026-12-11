// The app's current data container on iOS. iOS can change it on an app update, and saved media is
// stored with its absolute location, so a location from before the update needs the current one.
// capabilities.storage.fix_url reads it; capabilities.setup_database waits for it before opening the
// device database, which is where every stored location comes from.
var CONTAINER = /\/Containers\/Data\/Application\/[0-9A-Fa-f-]{36}\//;

var container = {
  wait: 3000, // the app goes on without it: saved media may not load, but nothing else depends on it
  reset: function() {
    container.current = null;
    container.asked = null;
    container.wait = 3000;
  },
  // Calls `go_on` once the container is known. At once everywhere but the iOS app.
  before: function(go_on) {
    var cap = window.Capacitor;
    var files = cap && cap.Plugins && cap.Plugins.Filesystem;
    var ios_app = cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform() &&
                  typeof cap.getPlatform === 'function' && cap.getPlatform() === 'ios';
    if(!ios_app || !files || typeof files.getUri !== 'function' || container.current) { go_on(); return; }
    var gone_on = false;
    var once = function() { if(!gone_on) { gone_on = true; clearTimeout(timer); go_on(); } };
    var timer = setTimeout(once, container.wait);
    container.asked = container.asked || files.getUri({ path: 'image', directory: 'LIBRARY_NO_CLOUD' });
    container.asked.then(function(res) {
      var found = res && res.uri && res.uri.match(CONTAINER);
      if(found) { container.current = found[0]; }
      once();
    }, once);
  },
  // `url` in the current container, when it is a file in an app container; otherwise `url`.
  current_url: function(url) {
    if(!container.current || typeof url !== 'string' || !url.match(/_capacitor_file_|^file:/)) { return url; }
    return url.replace(CONTAINER, container.current);
  }
};
container.reset();

export default container;
