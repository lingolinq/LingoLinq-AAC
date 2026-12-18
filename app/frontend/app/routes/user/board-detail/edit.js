import Route from '@ember/routing/route';
import { later as runLater } from '@ember/runloop';
import { inject as service } from '@ember/service';
import boardDetailCache from '../../../utils/board_detail_cache';
import { wait_until_session_user } from '../../../utils/session_user_wait';

function scrollAllToTop() {
  window.scrollTo(0, 0);
  var content = document.getElementById('content');
  if (content) { content.scrollTop = 0; }
  var main = document.querySelector('.md-board-detail-main');
  if (main) { main.scrollTop = 0; }
  var shell = document.querySelector('.md-shell--board-detail');
  if (shell) { shell.scrollTop = 0; }
}

export default Route.extend({
  router: service(),
  appState: service('app-state'),
  stashes: service('stashes'),
  session: service('session'),

  // How long opening the editor by its address waits for the signed-in user before the premium
  // check in setupController runs without one. The same limit as the offline wait in routes/user.js.
  session_user_wait_ms: 10000,

  model: function() {
    return this.modelFor('user.board-detail');
  },

  // On a load, `sessionUser` is still arriving when this route is set up, and the premium check
  // (services/app-state.js check_for_needing_purchase) shows "Premium Membership Required" when there
  // is no user. Wait here, before this route is set up: on a load Ember shows the board loading page
  // (templates/user/board-detail-loading.hbs), and entering it sets up the application route, whose
  // find_user usually supplies the user and ends the wait early. Ember drops this transition if the
  // person goes elsewhere. The check is unchanged but now judges the real user, so a modeling-only user is
  // stopped here as in the app (before, no user let them in); no user by the limit shows the notice as before.
  afterModel: function() {
    this._stop_session_user_wait();
    if(this.appState.get('sessionUser') || !this.session.get('isAuthenticated')) { return; }
    var _this = this;
    var wait = wait_until_session_user(this.appState, {timeout: this.session_user_wait_ms});
    this._session_user_wait = wait;
    return wait.promise.then(function() {
      if(_this._session_user_wait === wait) { _this._session_user_wait = null; }
    });
  },

  _stop_session_user_wait: function() {
    var wait = this._session_user_wait;
    this._session_user_wait = null;
    if(wait) { wait.cancel(); }
  },

  willDestroy: function() {
    this._stop_session_user_wait();
    this._super(...arguments);
  },

  setupController: function(controller, model) {
    controller.set('model', model);
    var _this = this;
    var boardDetailController = this.controllerFor('user.board-detail');

    if(!model || refuse_device_copy(boardDetailController)) {
      _this.router.transitionTo('user.board-detail', boardDetailController.get('user.user_name') || 'unknown', boardDetailController.get('boardname') || 'unknown');
      return;
    }
    // On entering the edit page, always present the right panel fully
    // expanded with the complete section list — don't restore the
    // accordion section that happened to be open on a previous visit.
    // (board-detail is a singleton controller, so right_panel_open_section
    // otherwise persists across entries.)
    boardDetailController.set('right_panel_collapsed', false);
    boardDetailController.set('right_panel_open_section', null);
    // Engage the grid fade-in overlay SYNCHRONOUSLY before any render.
    // The grid renders with opacity:0 during the entry churn (cached
    // buttons → _build_from_raw rebuild → process_for_displaying rebuild).
    // Primary clear-signal: the controller's _grid_loading_settle observer
    // watches ordered_buttons and clears grid_loading 150ms after the last
    // replacement. This fallback runLater is a safety net in case the
    // observer never fires (e.g., ordered_buttons doesn't change).
    boardDetailController.set('grid_loading', true);
    runLater(function() {
      if(!boardDetailController.isDestroyed && !boardDetailController.isDestroying) {
        boardDetailController.set('grid_loading', false);
      }
    }, 800);
    scrollAllToTop();
    _this.appState.check_for_needing_purchase().then(function() {
      boardDetailController.set('edit_mode', true);
      boardDetailController.set('board_collapsed', false);
      // Speak-mode grid cells are plain objects from _make_btn (with
      // display_as_hidden). Rebuild as Ember Button instances before any
      // editManager undo/save path runs clone_state / Button.create.
      if(boardDetailController._last_raw) {
        boardDetailController.processButtons();
      }
      _this.stashes.persist('current_mode', 'edit');
      // If a modeling session is live (e.g. supervisor speaking-as / modeling-for
      // a supervisee), pause the modeled-event tagging while on the edit page.
      // The session itself stays intact and resumes automatically on resetController.
      if(_this.appState.get('modeling')) {
        _this.appState.set('modeling_paused', true);
      }
      // Drop the raw cache for this board so any subsequent re-entry
      // refetches fresh server state. Save flow re-populates after the
      // round-trip; this guards the case where edits are abandoned and
      // the next read should still come from the server.
      var key = model && model.get && model.get('key');
      var id = model && model.get && (model.get('id') || model.get('global_id'));
      if(key) { boardDetailCache.invalidate(key); }
      if(id) { boardDetailCache.invalidate(id); }
      runLater(scrollAllToTop, 50);
      runLater(scrollAllToTop, 200);
    }, function() {
      // Purchase required but not completed
    });
  },

  resetController: function(controller, isExiting) {
    if(isExiting) {
      var boardDetailController = this.controllerFor('user.board-detail');
      boardDetailController.reset_edit_baseline();
      boardDetailController.set('edit_mode', false);
      boardDetailController.set('paint_mode', null);
      boardDetailController.set('color_picker_button', null);
      // Restore the center section to its default-collapsed state on
      // exit. setupController above sets `board_collapsed: false` so
      // the editor can see board details (description / Quick Phrases /
      // Categories / Color Key pills) while editing; without restoring
      // it here, browser-back / Save+Exit / Discard would all leave
      // speak-mode rendering with that expanded panel still showing.
      // Default in the controller is `true` (collapsed) which matches
      // the canonical speak-mode look.
      boardDetailController.set('board_collapsed', true);
      // Clear level-paint + preview state on exit so re-entry starts fresh.
      boardDetailController.send('clear_level_paint');
      // ALWAYS return to speak mode on exit, so `speak_mode` flips true again
      // (restoring speak chrome, logging, scanning, and the modeling badge).
      // The parent board-detail route holds the invariant "board-detail
      // operates as speak mode" (routes/user/board-detail.js:453-457), but its
      // setupController does NOT re-run on a child-subroute exit, so nothing
      // else restores it here. app-state's speak_mode observer already documents
      // this exact contract: it SKIPS its teardown when entering edit precisely
      // because "the edit route's resetController restores current_mode='speak'
      // on exit" (services/app-state.js:2859-2864).
      //
      // This used to be conditional on an active modeling session, which
      // satisfied that contract only for supervisors and stranded every other
      // editor in 'default' — sitting on board-detail with speak_mode false.
      // That broke the speak surface (logging/scanning/sidebar) and made
      // board-detail chrome clicks double-dispatch, which showed up as the
      // options (⋮) menu appearing dead after an edit round-trip.
      //
      // If the user is instead navigating AWAY from board-detail entirely, the
      // parent route's own resetController runs after this one and restores
      // 'default' when it had forced speak on entry (board-detail.js:496-500).
      this.stashes.persist('current_mode', 'speak');
      // Resume modeled-event tagging. Fires for Save and Exit, Discard, and
      // browser-back — all route exits trigger isExiting=true.
      this.appState.set('modeling_paused', false);
    }
  }
});

// A direct way in, such as a link or Back, that the board page's Edit button did not stop. An edit to
// a device copy would sync back over any newer version on the server with no conflict check
// (services/persistence.js#sync_changed).
export function refuse_device_copy(boardDetailController) {
  return (boardDetailController.get('served_from_device') || boardDetailController.get('served_stale')) ? boardDetailController._blocked_on_device_copy() : false; // a device copy, or an old memory copy
}
