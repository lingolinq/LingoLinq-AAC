import persistence from './persistence';
import capabilities from './capabilities';

/*
 * When the board pages may preload pictures nobody is looking at yet (folder pictures, the Board Collection drawer,
 * the sign-in prefetch's other boards), read by utils/board_detail_cache.js. Plan item 1.8: the first sync downloads
 * every picture to keep offline (services/persistence.js store_url_now, with Brian's `?cr=1` safeguard), so a preload
 * of the same pictures at the same time downloads the set twice.
 *
 * held(): true on Data Saver or 2G (capabilities.constrained_connection), while a sync runs (`syncing`), or while a
 * first sync is due on its own: auto-sync on, this device never synced (`last_sync_at` is 1, or not read yet), and no
 * sync has started in this app session (`last_sync_event_at`, set at every sync start and on cancel, memory only).
 * The last part releases the hold after a first sync that failed or was cancelled.
 *
 * saved(url): the device holds a saved copy the board grid shows instead of the online address
 * (persistence.has_local_copy; controllers/user/board-detail.js _resolve_cached_image_url), so preloading it is waste.
 */
var speculative_pictures = {
  held: function() {
    if(capabilities.constrained_connection()) { return true; }
    if(persistence.get('syncing')) { return true; }
    var last_sync_at = persistence.get('last_sync_at');
    return !!persistence.get('auto_sync') && !(last_sync_at > 1) && !persistence.get('last_sync_event_at');
  },
  saved: function(url) {
    return !!(url && typeof persistence.has_local_copy === 'function' && persistence.has_local_copy(url));
  }
};

export default speculative_pictures;
