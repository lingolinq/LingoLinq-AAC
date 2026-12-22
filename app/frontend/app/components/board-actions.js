import Component from '@ember/component';
import { inject as service } from '@ember/service';
import { computed } from '@ember/object';
import modalUtil from '../utils/modal';
import i18n from '../utils/i18n';
import editManager from '../utils/edit_manager';
import RSVP from 'rsvp';

/**
 * Board Actions Modal Component
 *
 * Converted from modals/board-actions template/controller to component
 * for the new service-based modal system.
 */
export default Component.extend({
  modal: service('modal'),
  appState: service('app-state'),
  router: service('router'),
  tagName: '',

  init() {
    this._super(...arguments);
    var self = this;
    this.ctrlAction = function(actionName) {
      var bound = Array.prototype.slice.call(arguments, 1);
      return function() {
        var args = bound.concat(Array.prototype.slice.call(arguments));
        var evt = args[args.length - 1];
        if (evt && typeof evt.preventDefault === 'function' && (evt.type || evt.target)) {
          if (evt.preventDefault) { evt.preventDefault(); }
          args.pop();
        }
        self.send.apply(self, [actionName].concat(args));
      };
    };
    this.ctrlActionNoBubble = function(actionName) {
      var bound = Array.prototype.slice.call(arguments, 1);
      return function(event) {
        if (event && event.stopPropagation) { event.stopPropagation(); }
        if (event && event.preventDefault) { event.preventDefault(); }
        self.send.apply(self, [actionName].concat(bound));
      };
    };

    const modalService = this.get('modal');
    const template = 'modals/board-actions';
    const options = (modalService && modalService.getSettingsFor && modalService.getSettingsFor(template)) ||
                    (modalService && modalService.settingsFor && modalService.settingsFor[template]) ||
                    this.get('model') || {};
    this.set('model', options);
  },

  cannot_edit: computed('model.board.permissions.edit', function() {
    const board = this.get('model.board');
    return !board || !board.permissions || !board.permissions.edit;
  }),

  cannot_categorize: computed('appState.currentUser', function() {
    return !this.get('appState.currentUser');
  }),

  /* Already-home boards do not offer "Set as Home Board". Same subject rule and
     same key comparison as controllers/user/board-detail.js#is_subject_home_board
     and components/board-collection.js#_subjectHomeKey — referenced_user (the
     communicator this board is being viewed for) falling back to the signed-in
     user. Both sides must be non-empty: a user with NO home board has
     `home_board.key` undefined, and `undefined === undefined` would report every
     board as already-home and withhold the row from exactly the people who have
     not set one yet. */
  is_subject_home_board: computed(
    'model.board.key',
    'appState.referenced_user',
    'appState.referenced_user.preferences.home_board.key',
    'appState.currentUser',
    'appState.currentUser.preferences.home_board.key',
    function() {
      const board = this.get('model.board');
      const key = board && (board.get ? board.get('key') : board.key);
      if (!key) { return false; }
      const subject = this.get('appState.referenced_user') || this.get('appState.currentUser');
      const home = subject && subject.get('preferences.home_board.key');
      return !!home && home === key;
    }
  ),

  can_set_as_home: computed('appState.currentUser', 'is_subject_home_board', function() {
    if (!this.get('appState.currentUser')) { return false; }
    return !this.get('is_subject_home_board');
  }),

  actions: {
    /* Page the modal body by just under a viewportful so a row of context carries over,
       matching components/speak-menu.js#scroll_menu. Smooth so the movement is
       followable — a panel that teleports is disorienting on a surface someone is
       scanning — with the instant fallback for browsers without scrollTo options.

       `update_scroll_affordances` runs again after the scroll because the `scroll` event
       does not fire for a smooth scroll until it actually moves, and the button just
       activated may need to disable itself at the end of the range. */
    scroll_actions(direction) {
      var body = document.querySelector('#board_actions_body');
      if(!body) { return; }
      var step = Math.max(120, body.clientHeight - 20);
      var target = direction === 'up' ? body.scrollTop - step : body.scrollTop + step;
      target = Math.min(Math.max(0, target), body.scrollHeight - body.clientHeight);
      if(body.scrollTo) {
        body.scrollTo({ top: target, behavior: 'smooth' });
      } else {
        body.scrollTop = target;
      }
      this.update_scroll_affordances();
    },
    close() {
      this.get('modal').close();
    },
    opening() {
      this.get('modal').setComponent(this);
    },
    closing() {},
    privacy() {
      const model = this.get('model');
      if (!model || !model.board) { return; }
      modalUtil.open('modals/board-privacy', { board: model.board, button_set: model.board.button_set });
    },
    categorize() {
      const model = this.get('model');
      if (!model || !model.board || !this.get('appState')) { return; }
      modalUtil.open('modals/tag-board', { board: model.board, user: this.appState.get('currentUser') });
    },
    langs() {
      const model = this.get('model');
      if (!model || !model.board) { return; }
      modalUtil.open('modals/slice-locales', { board: model.board, button_set: model.board.button_set });
    },
    translate() {
      const model = this.get('model');
      if (!model || !model.board) { return; }
      modalUtil.open('translation-select', { board: model.board, button_set: model.board.button_set });
    },
    swap_images() {
      const model = this.get('model');
      if (!model || !model.board) { return; }
      modalUtil.open('swap-images', { board: model.board, button_set: model.board.button_set });
    },
    download() {
      const _this = this;
      const model = this.get('model');
      if (!model || !model.board || !this.get('appState')) { return; }
      this.appState.assert_source().then(function() {
        if (!_this.get('model') || !_this.get('model.board')) { return; }
        const board = _this.get('model.board');
        const linked = board.get && board.get('linked_boards');
        const has_links = !!(linked && linked.length > 0);
        const board_id = (board.get && (board.get('key') || board.get('id'))) || board.id;
        modalUtil.open('download-board', { type: 'obf', has_links: has_links, id: board_id });
      }, function() {});
    },
    batch_recording() {
      const _this = this;
      const model = this.get('model');
      if (!model || !model.board || !this.get('appState')) { return; }
      const board = model.board;
      // The dialog adds the recordings' button saves to these options (batch-recording.js track_button_save).
      const options = { user: this.appState.get('currentUser'), board: board };
      // Outside edit mode the recordings are saved on the server board (batch-recording.js save_to_button), so
      // show them once those saves have settled, or the reload could read the board before the last one landed.
      // The board refreshes however the dialog closes: saved, closed or Escape (which rejects since #1384).
      // This component's model is the options object it was opened with, {board} (init above), so the board is
      // what reloads. Never in edit mode, checked before the reload and again when it lands (edit mode can start
      // while it loads): in edit mode the recordings went through the editor, and process_for_displaying redraws
      // from the board record without stopping in edit mode, so it would drop the unsaved edits.
      var editing = function() {
        return !!(_this.get('appState.edit_mode') || (editManager.controller && editManager.controller.get && editManager.controller.get('edit_mode')));
      };
      var reloadBoard = function() {
        if (!board || typeof board.reload !== 'function' || editing()) { return; }
        RSVP.allSettled(options.button_saves || []).then(function() {
          return board.reload();
        }).then(function() {
          if (_this.get('model') && !editing()) {
            board.load_button_set(true);
            editManager.process_for_displaying();
          }
        }, function() { /* offline or gone: the board on screen stays as it is */ });
      };
      modalUtil.open('batch-recording', options).then(reloadBoard, reloadBoard);
    },
    // SWITCHED OFF — the board SYMBOL-LAYOUT editor, which lives on the `setup`
    // route under `mode=layout`. The setup pages are NOT deleted (decision
    // confirmed 2026-08-15); only their access points are closed, and this is one
    // of them. routes/setup.js currently refuses every mode, so restoring this
    // transition alone would bounce the user home — the guard has to come off too.
    // No template invoked `board_layout`, so nothing regressed when it was
    // switched off. Its coupled state, `appState.board_layout_mode` (set here,
    // read in routes/user/board-detail.js and cleared by `close_board_layout` at
    // controllers/setup.js:828), is left dormant in place for the same reason.
    // board_layout() {
    //   var user = this.get('appState.currentUser');
    //   if (!user) { return; }
    //   var user_id = user.get('id');
    //   var board_key = this.get('model.board.key') || this.get('model.board.id');
    //   this.get('modal').close();
    //   this.get('appState').set('board_layout_mode', board_key);
    //   this.get('router').transitionTo('setup', { queryParams: { page: 'symbols', user_id: user_id, mode: 'layout' } });
    // },
    delete() {
      const model = this.get('model');
      if (!model || !model.board) { return; }
      modalUtil.open('confirm-delete-board', { board: model.board, redirect: true });
    },
    /* The three rows relocated from the board-detail edit panel. Each mirrors the
       controller action it replaces (controllers/user/board-detail.js), because
       this modal handles its own rows rather than delegating — see the siblings
       above. Keep them in step if either side changes. */
    suggestions() {
      const model = this.get('model');
      if (!model || !model.board || !this.get('appState')) { return; }
      modalUtil.open('button-suggestions', { board: model.board, user: this.appState.get('currentUser') });
    },
    open_button_stash() {
      /* The controller's version cleared its own `paint_mode` UI flag first, so
         the stash does not open with a paint brush still armed. That flag is
         board-detail controller state this component cannot reach; clearing the
         shared editManager paint mode is the half that actually governs what a
         click on a button DOES, so it is the half worth carrying over. */
      editManager.clear_paint_mode();
      modalUtil.open('button-stash');
    },
    set_as_home() {
      const model = this.get('model');
      if (!model || !model.board) { return; }
      // Say it once the dialog has set it, as Basic's opener does (controllers/application.js#setAsHome).
      modalUtil.open('set-as-home', { board: model.board }).then(function(res) {
        if (res && res.updated) { modalUtil.success(i18n.t('board_set_as_home', "Great! This is now the user's home board!"), true); }
      }, function() { });
    },
  },

  didInsertElement() {
  this._super(...arguments);
  var self = this;
    this.onClose = function() { self.send('close'); };
    this.onOpening = function() { self.send('opening'); };
    this.onClosing = function() { self.send('closing'); };

    /* Wire up the header's Up/Down pager. `tagName: ''` means this component has no
       element of its own, so the body is found by id rather than through `this.element`.

       Double rAF, copied from components/speak-menu.js and for its stated reasons: the
       rows do not exist in the DOM until Ember has rendered this open, and the
       container's `scrollHeight` is not meaningful until layout has run.
       `requestAnimationFrame` rather than anything from @ember/runloop because that
       import is lint-banned in this app (ember/no-runloop).

       Re-measured on scroll so the two buttons disable at the ends of the range, and on
       resize because `max-height: 70vh` means the viewport decides whether there is
       anything to scroll at all. Both listeners are read-only, hence `passive`. */
    this._scrollHandler = function() { self.update_scroll_affordances(); };
    this._measureFrame = window.requestAnimationFrame(function() {
      self._measureFrame = window.requestAnimationFrame(function() {
        self._measureFrame = null;
        if(self.isDestroyed || self.isDestroying) { return; }
        var body = document.querySelector('#board_actions_body');
        if(body && self._scrollHandler) {
          body.addEventListener('scroll', self._scrollHandler, { passive: true });
        }
        window.addEventListener('resize', self._scrollHandler, { passive: true });
        self.update_scroll_affordances();
      });
    });
},

  willDestroyElement() {
    this._super(...arguments);
    /* Paired teardown for everything didInsertElement set up. The modal is torn down and
       rebuilt every time it opens, so a listener left behind would accumulate one per
       open and keep firing against a destroyed component — and the pending rAF would run
       `update_scroll_affordances` (which calls `set`) on a destroyed object if the modal
       is closed within a frame or two of opening. */
    if(this._measureFrame) {
      window.cancelAnimationFrame(this._measureFrame);
      this._measureFrame = null;
    }
    if(this._scrollHandler) {
      var body = document.querySelector('#board_actions_body');
      if(body) { body.removeEventListener('scroll', this._scrollHandler); }
      window.removeEventListener('resize', this._scrollHandler);
    }
    this._scrollHandler = null;
  },

  /* Three values, not two, matching components/speak-menu.js#update_scroll_affordances:
   *   `menu_scrollable`   whether the pair renders at all — nothing to scroll, no control
   *   `at_scroll_top`     Up is disabled
   *   `at_scroll_bottom`  Down is disabled
   *
   * The 1px tolerance absorbs sub-pixel rounding: a container scrolled fully to the
   * bottom commonly reports `scrollTop + clientHeight` a fraction under `scrollHeight`,
   * which without it leaves a Down control that can no longer move anything.
   */
  update_scroll_affordances() {
    if(this.isDestroyed || this.isDestroying) { return; }
    var body = document.querySelector('#board_actions_body');
    if(!body) { this.set('menu_scrollable', false); return; }
    this.set('menu_scrollable', body.scrollHeight > body.clientHeight + 1);
    this.set('at_scroll_top', body.scrollTop <= 1);
    this.set('at_scroll_bottom', (body.scrollTop + body.clientHeight) >= (body.scrollHeight - 1));
  },

});
