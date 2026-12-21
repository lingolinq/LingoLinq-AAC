import Component from '@ember/component';
import { inject as service } from '@ember/service';
import { computed } from '@ember/object';
import RSVP from 'rsvp';
import LingoLinq from '../app';
import BoardHierarchy from '../utils/board_hierarchy';
import app_state from '../utils/app_state';
import persistence from '../utils/persistence';
import progress_tracker from '../utils/progress_tracker';

// Rejects when a load takes longer than ms, so a load that never settles cannot hold the dialog.
// A native timer, cleared on settle: a run-loop timer would hold every settled() in the tests.
function within(ms, promise) {
  return new RSVP.Promise(function(resolve, reject) {
    const timer = setTimeout(function() { reject({ error: 'timed out' }); }, ms);
    promise.then(resolve, reject).finally(function() { clearTimeout(timer); });
  });
}

/**
 * Board Privacy Modal Component
 *
 * Converted from modals/board-privacy template/controller to component
 * for the new service-based modal system.
 */
export default Component.extend({
  modal: service('modal'),
  tagName: '',
  // How long to wait for the button set before reading the live links instead, and then for those.
  button_set_wait: 60000,
  live_links_wait: 60000,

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
    // Try Again is removed while the boards reload, so focus moves to the boards area first and
    // keyboard and switch users keep their place.
    this.retryHierarchy = function(event) {
      var region = event && event.currentTarget && event.currentTarget.closest('.la-board-privacy-boards');
      if (region) { region.focus(); }
      self.send('loadHierarchy');
    };

    const modalService = this.get('modal');
    const template = 'modals/board-privacy';
    const options = (modalService && modalService.getSettingsFor && modalService.getSettingsFor(template)) ||
                    (modalService && modalService.settingsFor && modalService.settingsFor[template]) ||
                    this.get('model') || {};
    this.set('model', options);
    // Loading until the first load answers, so the status never says "No linked boards" too early.
    this.set('hierarchy', { loading: true });
    this.set('status', null);
    this.set('privacy', (options.board && options.board.get && options.board.get('public')) ? 'public' : 'private');
  },

  privacy_levels: computed(function() {
    return LingoLinq.publicOptions;
  }),

  actions: {
    close() {
      /* Close to the page the user started on — don't reopen the
         board-details info modal. Users reach Change Privacy via
         Board Actions from the board-detail edit page, so reopening
         board-details landed them on a modal they never opened. */
      this.get('modal').close();
    },
    opening() {
      this.get('modal').setComponent(this);
      this.set('status', null);
      const board = this.get('model.board');
      if (board && board.get) {
        this.set('privacy', board.get('public') ? 'public' : 'private');
      }
      this.send('loadHierarchy');
    },
    // Reached by this.send('loadHierarchy') from opening() and from retryHierarchy (Try Again).
    // eslint-disable-next-line lingolinq/no-orphaned-action
    loadHierarchy() {
      const board = this.get('model.board');
      const loading = { loading: true };
      const options = {
        deselect_on_different: true,
        prevent_keyboard: true,
        prevent_different: true
      };
      this.set('hierarchy', loading);
      if (!board) {
        this.set('hierarchy', { error: true });
        return;
      }
      // A closed dialog or a newer load makes this one stale: it starts no more requests and sets nothing.
      const stale = () => this.isDestroying || this.isDestroyed || this.get('hierarchy') !== loading;
      const loadLiveLinks = () => {
        if (stale()) { return RSVP.reject({ error: 'stale' }); }
        return within(this.get('live_links_wait'), BoardHierarchy.load_from_live_links(board,
          Object.assign({ include_disabled_links: true, should_stop: stale }, options)));
      };
      return within(this.get('button_set_wait'), BoardHierarchy.load_with_button_set(board, options)).then(function(hierarchy) {
        return hierarchy || loadLiveLinks();
      }, loadLiveLinks).then((hierarchy) => {
        if (stale()) { return; }
        this.set('hierarchy', hierarchy && hierarchy.get('live_links_incomplete') ? { error: true } : hierarchy);
      }, () => {
        if (stale()) { return; }
        this.set('hierarchy', { error: true });
      });
    },
    closing() {},
    nothing() {},
    update(rootOnly) {
      const _this = this;
      const hierarchy = this.get('hierarchy');
      if (!this.get('model.board') || this.get('status.loading') || (hierarchy && hierarchy.loading)) { return; }
      if (hierarchy && hierarchy.error && !rootOnly) { return; }
      const board_ids_to_include = !rootOnly && hierarchy && hierarchy.selected_board_ids
        ? hierarchy.selected_board_ids()
        : [];
      this.set('status', { loading: true });
      const boardId = this.get('model.board.id');
      persistence.ajax('/api/v1/boards/' + boardId + '/privacy', {
        type: 'POST',
        data: {
          privacy: this.get('privacy'),
          board_ids_to_update: board_ids_to_include
        }
      }).then(function(res) {
        progress_tracker.track(res.progress, function(event) {
          if (event.status === 'errored') {
            _this.set('status', { error: true });
          } else if (event.status === 'finished') {
            _this.set('status', { finished: true });
            _this.get('model.board').reload(true).then(function() {
              app_state.set('board_reload_key', Math.random() + '-' + (new Date()).getTime());
              _this.get('modal').close();
              /* Intentionally no _return_to_details() reopen — the
                 user lands on the underlying page with no modals
                 stacked behind. */
            }, function() {});
          }
        });
      }, function() {
        _this.set('status', { error: true });
      });
    }
  },

  didInsertElement() {
  this._super(...arguments);
  var self = this;
    this.onClose = function() { self.send('close'); };
    this.onOpening = function() { self.send('opening'); };
    this.onClosing = function() { self.send('closing'); };
    // Ember 5.12 modal migration: the service-based modal system does not
    // auto-invoke opening() (this.onOpening is vestigial), so build modal state
    // here on insert. Without this, opening() never runs. See assessment-settings.
    self.send('opening');
},

});
