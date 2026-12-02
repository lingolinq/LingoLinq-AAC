// Offline, with no board for Speak to open (no home board and no last board), Speak opens the boards saved on this
// device for the person, or the Always-Available Boards (/offline-boards) when none are (Traci, 2026-12-01, option B,
// then "yes for all" for every Speak Mode entry point; docs/task-management/2026-12-01_offline-speak-no-home-board.md).
// Online, the caller keeps its own flow.
import RSVP from 'rsvp';
import { getOwner } from '@ember/application';
import { device_board_list, current_device_db_user } from './offline_board_list';
import offline_shell from './offline_shell';
import { within, DEVICE_READ_WAIT_MS } from './board_device_copy';
import { same_person } from './backend_user_id';
import { is_basic_viewer, hand_off_index_nav } from './basic_landing';

// Would Boards on This Device list a board for `user`? The same read and options its views use
// (components/dashboard/classic-view.js load_device_boards, controllers/user/index.js show_device_boards), so Speak
// never lands on an empty or "can't be shown" list: a device database that is not the signed-in person's (`me`), an
// empty list and a failed read are all no. Another person's boards count only when the viewer may model for them
// (`opts.may_model`), as Modern's boards page lists them (show_device_boards). A read still running after `opts.wait_ms` counts as yes, as device_has_board
// (utils/board_device_copy.js) treats a slow database; the view then shows its own "Finding..." until it lands.
export function saved_for_speak(store, user, persistence, opts) {
  opts = opts || {};
  var user_name = user && user.get && user.get('user_name');
  if(!user_name || !opts.me || (opts.me !== user_name && !opts.may_model)) { return RSVP.resolve(false); }
  var read = device_board_list(store, user, {
    storage: opts.storage,
    sync_log: persistence.get('sync_log'),
    verdicts: function() { return persistence.get('board_verdicts'); },
    shared: opts.shared,
    me: opts.me
  }).then(function(records) { return !records.read_failed && records.length > 0; });
  return within(read, opts.wait_ms || DEVICE_READ_WAIT_MS).then(function(saved) { return saved !== false; });
}

// The tap, once a caller knows where its Boards on This Device is. False when online: nothing happens and the caller
// goes on as before. Offline it takes the tap and returns true: a second tap while the device is read is ignored
// (`holder`), and when `ctx.alive()` is false by the time the read lands (the person went elsewhere) it goes nowhere.
// `ctx.device_view` false skips the read: there is no Boards on This Device to open for this person.
function land(holder, ctx) {
  if(!ctx.persistence || ctx.persistence.get('online')) { return false; }
  if(holder._offlineSpeakPending) { return true; }
  holder._offlineSpeakPending = true;
  var decide = ctx.device_view === false ? RSVP.resolve(false) : saved_for_speak(ctx.store, ctx.user, ctx.persistence, ctx);
  decide.then(function(saved) {
    holder._offlineSpeakPending = false;
    if(!ctx.alive()) { return; }
    if(saved) {
      ctx.open_device_boards();
    } else {
      ctx.router.transitionTo('offline_boards');
    }
  });
  return true;
}

// The Speak tap on a dashboard (`view`: components/dashboard/authenticated-view.js, or classic-view.js, which extends
// it), for the person themself. The view says how its Boards on This Device opens (`_openDeviceBoards`); a dashboard
// torn down meanwhile goes nowhere.
export function offline_speak_landing(view, user) {
  return land(view, {
    persistence: view.get('persistence'),
    store: view.get('store'),
    user: user,
    storage: view.get('device_storage'),
    me: view.device_db_user(),
    shared: offline_shell.device_trust(view.get('appState.sessionUser')) !== 'trusted',
    router: view.get('router'),
    alive: function() { return !view.isDestroyed && !view.isDestroying; },
    open_device_boards: function() { view._openDeviceBoards(user); }
  });
}

// Every other Speak Mode entry point (the top bar, the Speak menu, Speak as / Model for, the pickers): app-state's
// home_in_speak_mode asks this when it has no board to open (services/app-state.js, its no-board branch), for the
// person Speak was for. Its Boards on This Device:
// - Modern: that person's boards page (`user.boards`), which lists another person's device boards when the viewer may
//   model for them;
// - Basic, the viewer themself: the home page's Boards tab, by the tab handoff (taken when the home page renders) and
//   `device_boards_tab_request`, which an open Basic home page watches (classic-view.js);
// - Basic, another person: none (its Boards tab lists the viewer's own, and its page for another person's boards needs
//   the network), so the Always-Available Boards, without a read.
// The page is "left" when its URL changed while the device was read. `deps` replaces the device in tests.
// An object, so the app-state wiring can be tested with a stub (tests/utils/app_state-test.js).
var offlineSpeak = {
  landing: function(appState, user, deps) {
    deps = deps || {};
    var router = appState.get('router');
    var url = router && router.get('currentURL');
    var session = appState.get('sessionUser');
    var self = !!user && same_person(user, session, session);
    var basic = is_basic_viewer(appState, session);
    return land(appState, {
      persistence: appState.get('persistence'),
      store: deps.store || getOwner(appState).lookup('service:store'),
      user: user,
      storage: deps.storage,
      me: deps.me !== undefined ? deps.me : current_device_db_user(),
      may_model: !self && !!(user && user.get && user.get('permissions.model')),
      shared: offline_shell.device_trust(session) !== 'trusted',
      device_view: !(basic && !self),
      router: router,
      alive: function() { return !appState.isDestroyed && !appState.isDestroying && router.get('currentURL') === url; },
      open_device_boards: function() {
        if(basic) {
          hand_off_index_nav(appState, 'boards');
          appState.incrementProperty('device_boards_tab_request');
          router.transitionTo('index');
        } else {
          router.transitionTo('user.boards', user.get('user_name'));
        }
      }
    });
  }
};
export default offlineSpeak;
