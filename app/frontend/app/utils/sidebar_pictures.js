import RSVP from 'rsvp';
import LingoLinq from '../app';
import templateHelpers from './template_helpers';
import { optional_picture } from './optional_picture';

// The sidebar's pictures that no board visit saves, kept for offline use by the sync's "sync user data" step
// (services/persistence.js sync_user).
//
// - The picture of a sidebar entry that opens no board, such as the "Alert" button every account's default sidebar
//   has (app/models/user.rb default_sidebar_boards). The sync saves a sidebar picture only when it visits that
//   entry's board (utils/offline_sync_seeds.js takes entries with a key), so before this one Alert showed a
//   placeholder offline, or a broken picture on a shared device.
// - The placeholder a picture that will not load is swapped for (utils/button.js broken_image, the sidebar's
//   `onerror`). A trusted device has it from the offline app copy (utils/offline_shell.js), but a shared device keeps
//   no such copy, so offline the placeholder failed too and the browser drew its broken-picture icon. broken_image
//   looks for a saved copy of it (persistence.find_url) once the file itself fails.
//
// Each picture is optional (utils/optional_picture.js): one that fails or never answers is tried again on the next
// sync and never fails the sync; a full device still does.

// The placeholder's address, the same string utils/button.js broken_image swaps in and then looks up.
export function placeholder_picture() {
  return templateHelpers.path('images/square.svg');
}

// The pictures of the sidebar entries the person sees that open no board. Hidden entries are not shown
// (models/user.js sidebar_boards_with_fallbacks), so their pictures are not saved.
export function sidebar_pictures_without_boards(user) {
  var urls = [];
  var boards = (user && typeof user.get === 'function' && user.get('preferences.sidebar_boards')) || [];
  boards.forEach(function(entry) {
    if(!entry || entry.key || entry.hidden) { return; }
    if(LingoLinq.remote_url(entry.image) && urls.indexOf(entry.image) === -1) { urls.push(entry.image); }
  });
  return urls;
}

// `sync` is the persistence service. Resolves when every picture is saved, has failed or ran out of time; rejects
// only when the device is full (`quota_maxed`). The sidebar's pictures are marked to keep (`importantIds`), as the
// pictures of the boards the sync visits are.
export function save_sidebar_pictures(sync, user, importantIds) {
  var save = function(url, keep) {
    if(keep) { importantIds.push('dataCache_' + url); }
    if(sync.store_url_quick_check(url, 'image')) { return RSVP.resolve({}); }
    return optional_picture(sync.store_url(url, 'image', false, false, sync.get('sync_progress.sync_id')), sync.time_promise, sync.get('optional_picture_ms'));
  };
  var saves = sidebar_pictures_without_boards(user).map(function(url) { return save(url, true); });
  saves.push(save(placeholder_picture(), false));
  return RSVP.all(saves);
}

export default { placeholder_picture: placeholder_picture, sidebar_pictures_without_boards: sidebar_pictures_without_boards, save_sidebar_pictures: save_sidebar_pictures };
