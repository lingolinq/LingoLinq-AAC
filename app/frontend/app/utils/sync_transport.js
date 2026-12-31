// Time limits for sync downloads that end a request when data stops arriving, not at a fixed total time (#1212, sync
// plan item 1.2; docs/task-management/2026-12-19_sync-stall-timeouts.md). Every native download stack works this way
// (URLSession's request timeout resets when data arrives; Android's DownloadManager times each read): on a slow link a
// large download that is still receiving bytes is healthy, and cutting it off wastes what it already received.
//
// The clock is set up in jQuery's `xhr` factory, the one request hook that reaches jQuery from the Ember Data adapter
// (its ajaxOptions replaces `beforeSend`, @ember-data/adapter rest.js ajaxOptions). The factory makes the native
// XMLHttpRequest and aborts it:
// - when no headers arrive within `limits.header_ms` of sending;
// - when, after the headers, no bytes arrive for `limits.stall_ms` (each `progress` event restarts the clock).
// A native abort reaches jQuery's error callback with status 0 (jQuery 3.7.1 sets onabort to it), so the caller sees
// the same failure a dropped connection gives. The overall ceiling stays jQuery's own `timeout`.
//
// In the iOS app (`capabilities.ios_app`) nothing is armed: Capacitor 8 hands a GET's headers and body to the page
// only once the whole response has arrived (ios WebViewAssetHandler.swift), so the page has no signal to time, and an
// abort there does not stop the native transfer. Only the ceiling applies. GET only: for any other method the app's
// Capacitor bridge reports headers the moment it sends, so this clock would measure the wrong thing.
import capabilities from './capabilities';

// Whether the server gives any sign of life. A connection can be up with nothing behind it (a school's Wi-Fi whose
// internet is down): every board then waits header_ms on every try, and a sync that used to give up in minutes would
// take most of an hour. So once a download ends at header_ms with no reply at all, a sync's lookups wait only the caller limit, as
// before #1212 (utils/sync_board_wait.js keep_waiting), and the first headers or bytes of any board download, in any
// lookup, bring the long wait back. A download that stalled part way does not count: the server had replied. Never
// false in the iOS app, where the page sees nothing until a download ends.
var replies = true;
export function server_replies() { return replies; }
export function note_server_reply(replied) { replies = !!replied; }

export function stall_xhr(limits) {
  return function() {
    var xhr = new window.XMLHttpRequest();
    if(capabilities.ios_app) { return xhr; }
    var timer = null;
    var headers = false;
    var arm = function(ms) {
      clearTimeout(timer);
      timer = setTimeout(function() { if(!headers) { note_server_reply(false); } xhr.abort(); }, ms);
    };
    xhr.addEventListener('loadstart', function() { arm(limits.header_ms); });
    xhr.addEventListener('readystatechange', function() {
      if(xhr.readyState >= 2 && xhr.readyState < 4 && !headers) { headers = true; note_server_reply(true); arm(limits.stall_ms); }
    });
    xhr.addEventListener('progress', function() { headers = true; note_server_reply(true); arm(limits.stall_ms); });
    xhr.addEventListener('loadend', function() { clearTimeout(timer); });
    return xhr;
  };
}
