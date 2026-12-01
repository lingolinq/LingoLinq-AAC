// Offline, with no board for Speak to open (no home board and no last board), Speak opens the boards saved on this
// device for the person, or the Always-Available Boards (/offline-boards) when none are (Traci, 2026-12-01, option B;
// docs/task-management/2026-12-01_offline-speak-no-home-board.md). Online, the caller keeps its own flow.
import RSVP from 'rsvp';
import { device_board_list } from './offline_board_list';
import offline_shell from './offline_shell';
import { within, DEVICE_READ_WAIT_MS } from './board_device_copy';

// Would Boards on This Device list a board for `user`? The same read and options its views use
// (components/dashboard/classic-view.js load_device_boards, controllers/user/index.js show_device_boards), so Speak
// never lands on an empty or "can't be shown" list: a device database that is not this person's (`me`), an empty list
// and a failed read are all no. A read still running after `opts.wait_ms` counts as yes, as device_has_board
// (utils/board_device_copy.js) treats a slow database; the view then shows its own "Finding..." until it lands.
export function saved_for_speak(store, user, persistence, opts) {
  opts = opts || {};
  var user_name = user && user.get && user.get('user_name');
  if(!user_name || opts.me !== user_name) { return RSVP.resolve(false); }
  var read = device_board_list(store, user, {
    storage: opts.storage,
    sync_log: persistence.get('sync_log'),
    verdicts: function() { return persistence.get('board_verdicts'); },
    shared: opts.shared,
    me: opts.me
  }).then(function(records) { return !records.read_failed && records.length > 0; });
  return within(read, opts.wait_ms || DEVICE_READ_WAIT_MS).then(function(saved) { return saved !== false; });
}

// The Speak tap on a dashboard (`view`: components/dashboard/authenticated-view.js, or classic-view.js, which extends
// it). False when online: nothing happens and the caller goes on as before. Offline it takes the tap and returns true:
// a second tap while the device is read is ignored, and a dashboard torn down meanwhile (the person went elsewhere)
// goes nowhere. The view says how its Boards on This Device opens (`_openDeviceBoards`).
export function offline_speak_landing(view, user) {
  var persistence = view.get('persistence');
  if(!persistence || persistence.get('online')) { return false; }
  if(view._offlineSpeakPending) { return true; }
  view._offlineSpeakPending = true;
  saved_for_speak(view.get('store'), user, persistence, {
    storage: view.get('device_storage'),
    me: view.device_db_user(),
    shared: offline_shell.device_trust(view.get('appState.sessionUser')) !== 'trusted'
  }).then(function(saved) {
    view._offlineSpeakPending = false;
    if(view.isDestroyed || view.isDestroying) { return; }
    if(saved) {
      view._openDeviceBoards(user);
    } else {
      view.get('router').transitionTo('offline_boards');
    }
  });
  return true;
}
