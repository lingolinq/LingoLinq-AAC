import RSVP from 'rsvp';
import LingoLinq from '../app';
import { optional_picture } from './optional_picture';
import { save_or_join } from './picture_downloads';

// The pictures of the sidebar entries that open no board, such as the "Alert" button every account's default sidebar
// has (app/models/user.rb default_sidebar_boards), kept for offline use by the sync's "sync user data" step
// (services/persistence.js sync_user). The sync saves a sidebar picture only when it visits that entry's board
// (utils/offline_sync_seeds.js takes entries with a key), so before this Alert had no picture offline: a placeholder,
// or on a shared device (no offline app copy, utils/offline_shell.js) a broken-picture icon.
//
// Each picture is optional (utils/optional_picture.js): one that fails or never answers is tried again on the next
// sync and never fails the sync; a full device still does.

// The pictures of the sidebar entries the person sees that open no board. Hidden entries are not shown
// (models/user.js sidebar_boards_with_fallbacks), so their pictures are not saved.
export function sidebar_pictures_without_boards(user) {
  var urls = [];
  var boards = (user && typeof user.get === 'function' && user.get('preferences.sidebar_boards')) || [];
  boards.forEach(function(entry) {
    if(!entry || entry.key || entry.hidden) { return; }
    if(typeof entry.image === 'string' && LingoLinq.remote_url(entry.image) && urls.indexOf(entry.image) === -1) { urls.push(entry.image); } // the server keeps `image` as sent
  });
  return urls;
}

// `sync` is the persistence service. Resolves when every picture is saved, has failed or ran out of time; rejects
// only when the device is full (`quota_maxed`). The sidebar's pictures are marked to keep (`importantIds`), as the
// pictures of the boards the sync visits are.
export function save_sidebar_pictures(sync, user, importantIds) {
  return RSVP.all(sidebar_pictures_without_boards(user).map(function(url) {
    importantIds.push('dataCache_' + url);
    if(sync.store_url_quick_check(url, 'image')) { return RSVP.resolve({}); }
    // Not the queued store_url: this runs inside a timed step (services/persistence.js "sync user data"). Joined, as
    // the queue's downloads are: every account's Alert has the same address, and a supervisor's supervisees sync at once.
    return optional_picture(save_or_join(sync, { url: url, type: 'image' }), sync.time_promise, sync.get('optional_picture_ms'));
  }));
}

export default { sidebar_pictures_without_boards: sidebar_pictures_without_boards, save_sidebar_pictures: save_sidebar_pictures };
