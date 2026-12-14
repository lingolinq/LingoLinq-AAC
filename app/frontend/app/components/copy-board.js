import EmberObject from '@ember/object';
import Component from '@ember/component';
import { inject as service } from '@ember/service';
import { observer } from '@ember/object';
import { computed } from '@ember/object';
import modal from '../utils/modal';
import i18n from '../utils/i18n';
import LingoLinq from '../app';
import loadHierarchyForCopyModal from '../utils/copy_hierarchy_loader';
import { board_language_for_session } from '../utils/board_display_locale';

function copies_linked_boards(action) {
  return action !== 'keep_links' && action !== 'remove_links';
}

/**
 * Copy Board modal (Phase 2).
 */
export default Component.extend({
  modal: service('modal'),
  appState: service('app-state'),
  stashes: service('stashes'),
  store: service('store'),
  tagName: '',

  init() {
    this._super(...arguments);
    var self = this;
    /* The <ModalDialog> handlers, assigned HERE and not in didInsertElement (2026-10-02):
       <ModalDialog> reads @action/@opening/@closing on its FIRST render, before didInsertElement,
       and a later plain assignment never re-binds -- the class components/copying-board.js
       documents. With @action undefined, a backdrop click fell back to utils/modal.close(), a
       SUCCESS with no decision, and the board preview's "Copy For..." went on to open the
       copying window. Now a backdrop click runs `close` below: utils modal.close(false), a cancel. */
    this.onClose = function() { self.send('close'); };
    this.onOpening = function() { self.send('opening'); };
    this.onClosing = function() { self.send('closing'); };
    // Try Again disappears once the lookup starts, which would drop keyboard focus to the page behind the dialog:
    // hand it to the dialog's Cancel button, which is always there and enabled (copy-board.hbs footer). The live
    // status region announces "Checking user..." and the result.
    this.onRetryLookup = function(evt) {
      const dialog = evt && evt.currentTarget && evt.currentTarget.closest && evt.currentTarget.closest('.modal-content');
      const cancel = dialog && dialog.querySelector('.md-modal-footer .md-modal-btn--cancel');
      self.send('retry_user_lookup');
      if (cancel) { cancel.focus(); }
    };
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
    const template = 'copy-board';
    const options = (modalService && modalService.getSettingsFor && modalService.getSettingsFor(template)) ||
                    (modalService && modalService.settingsFor && modalService.settingsFor[template]) ||
                    this.get('model') || {};
    this.set('model', options);
    this.runOpening();
    // runOpening picks the person while the dialog is being created, and Ember runs no observer for a value set during
    // init, so user_board never loaded that pick: load it here. Opened without a board, runOpening runs later
    // (runOpeningWhenBoardReady) and the observer loads it. Preselecting their preferred library stays a pick's job.
    if (this.get('_copyBoardInitialized') && this.get('currently_selected_id')) {
      this.load_selected_user(false);
    }
  },

  runOpening() {
    if (!this.get('model.board')) { return; }
    if (this.get('_copyBoardInitialized')) { return; }
    this.set('_copyBoardInitialized', true);
    // This component is tagless, so initialize modal state without relying on didInsertElement.
    this.set('model.jump_home', true);
    this.set('model.keep_as_self', false);
    this.set('board_name', this.get('model.board.name'));
    this.set('board_prefix', this.get('model.board.prefix'));
    this.set('current_user', null);
    this.set('sidebar_board', null);
    this.set('in_board_set', null);
    this.set('in_sidebar_set', null);
    this.set('disconnect', null);
    this.set('set_as_home', false);
    this.set('symbol_library', 'original');
    this.set('new_owner', null);
    this.set('show_more_options', false);
    this.set('show_board_picker', false);
    this.set('hierarchy', null);
    this.set('hierarchy_loading', false);
    this.set('default_locale', board_language_for_session(this.get('stashes'), this.get('model.board')));
    this.set('home_board', null);
    this.load_copy_hierarchy();
    const user_name = this.get('model.selected_user_name');
    let supervisees = [];
    this.set('model.known_supervisees', supervisees);
    if (this.get('appState').get('sessionUser.supervisees.length')) {
      let selected_user_id = null;
      let speaking_id = null;
      this.get('appState').get('sessionUser.known_supervisees').forEach(function(supervisee) {
        const res = EmberObject.create(supervisee);
        res.set('currently_speaking', this.get('appState').get('currentUser.id') === supervisee.id);
        res.set('disabled', !supervisee.edit_permission);
        if (user_name && supervisee.user_name === user_name && supervisee.edit_permission) {
          selected_user_id = supervisee.id;
        }
        if (res.get('currently_speaking') && supervisee.edit_permission) {
          speaking_id = supervisee.id;
        }
        supervisees.push(res);
      }.bind(this));
      this.set('model.known_supervisees', supervisees);
      // Default to the supervisee being spoken as, else "me" (self), so the modal opens with a valid selection
      // instead of a required-pick prompt. A copy made while speaking as a supervisee you can edit went to them (the
      // openers sent a copy with no user to appState.currentUser), so the dialog now shows them as its person. One you
      // can only supervise stays unselectable ("me"): their set and sidebar copies need edit rights
      // (users_controller.rb#replace_board), so offering those would fail after the copy was made.
      this.set('currently_selected_id', selected_user_id != null ? selected_user_id : (speaking_id || 'self'));
    } else {
      this.set('currently_selected_id', 'self');
    }
  },

  runOpeningWhenBoardReady: observer('model.board', function() {
    this.runOpening();
  }),

  has_supervisees: computed('model.known_supervisees.length', 'appState.sessionUser.managed_orgs.length', function() {
    return this.get('model.known_supervisees.length') > 0 || this.get('appState.sessionUser.managed_orgs.length') > 0;
  }),

  linked: computed('model.board.buttons', 'model.board.linked_boards', 'model.board.linked_boards.length', 'model.board.downstream_boards', 'model.board.downstream_board_ids', 'model.board.downstream_board_ids.length', 'model.original_board', function() {
    return (this.get('model.board.linked_boards') || []).length > 0 ||
      (this.get('model.board.downstream_boards') || 0) > 0 ||
      (this.get('model.board.downstream_board_ids.length') || 0) > 0 ||
      !!this.get('model.original_board');
  }),

  show_linked_copy_hint: computed('linked', 'loading', 'error', function() {
    return !!this.get('linked') && !this.get('loading') && !this.get('error');
  }),

  // Only block a full-set copy after the user opens the picker and deselects
  // the root board. A collapsed picker means "copy all", so the primary button
  // stays enabled even if hierarchy.root.selected is briefly unset.
  copy_full_set_disabled: computed('show_board_picker', 'hierarchy.root_deselected', 'home_copy', function() {
    return !this.get('home_copy') && !!this.get('show_board_picker') && !!this.get('hierarchy.root_deselected');
  }),

  // A home-board copy copies the whole set (#1102, Traci 2026-10-01). With "Set as My Home Board" ticked the home copy is
  // the only full-set copy offered (copy-board.hbs), so the board choice is hidden, and a selection made before it was
  // ticked neither applies nor disables it. On the current home board (`home_board`) the choice stays, because More
  // Options also offers a plain "Copy Board & All Linked Boards" it applies to (copy-just-this-board.hbs); there the
  // home button ignores it (tweakBoard) and is never disabled by it (copy-board.hbs).
  home_copy: computed('set_as_home', function() {
    return !!this.get('set_as_home');
  }),

  // Show the linked-board picker under the copy-set hint. Hidden while the
  // destination-user lookup is in flight so it appears with that hint rather
  // than jumping in above "Checking user...". Not for a home copy (home_copy).
  show_copy_hierarchy: computed('linked', 'loading', 'error', 'hierarchy', 'hierarchy_loading', 'home_copy', function() {
    if (!this.get('linked') || this.get('loading') || this.get('error') || this.get('home_copy')) {
      return false;
    }
    return !!(this.get('hierarchy') || this.get('hierarchy_loading'));
  }),

  load_copy_hierarchy() {
    const board = this.get('model.board');
    if (!board || !this.get('linked')) {
      this.set('hierarchy_loading', false);
      this.set('hierarchy', null);
      return;
    }
    const _this = this;
    this.set('hierarchy_loading', true);
    this.set('hierarchy', null);
    loadHierarchyForCopyModal(board, {
      skipBoardReloadForCopyModal: true,
      expand_all: true,
      early_live_links_delay_ms: this.get('earlyLiveLinksDelayMs')
    }).then(function(result) {
      if (_this.get('isDestroyed') || _this.get('isDestroying')) { return; }
      _this.set('hierarchy_loading', false);
      const hierarchy = result && result.hierarchy;
      if (hierarchy && hierarchy.get && hierarchy.get('root')) {
        _this.set('hierarchy', hierarchy);
      }
    }, function() {
      if (_this.get('isDestroyed') || _this.get('isDestroying')) { return; }
      _this.set('hierarchy_loading', false);
      _this.set('hierarchy', null);
    });
  },

  locales: computed(function() {
    const list = i18n.get('translatable_locales');
    const res = [{ name: i18n.t('choose_locale', "[Choose a Language]"), id: '' }];
    for (const key in list) {
      res.push({ name: list[key], id: key });
    }
    res.push({ name: i18n.t('unspecified', "Unspecified"), id: '' });
    return res;
  }),

  allow_new_user: computed('model.board.copying_state.limited', 'model.board.user_name', 'appState.sessionUser.user_name', function() {
    return this.get('model.board.copying_state.limited') ||
        (this.get('appState').get('sessionUser.user_name') && this.get('appState').get('sessionUser.user_name') === this.get('model.board.user_name'));
  }),

  // The libraries the selected user can use: what the full-copy buttons apply (the copy is swapped as them,
  // User#copy_board_links). The single-board copies are checked against the caller in tweakBoard.
  symbol_libraries: computed('current_user', 'current_user.enabled_protected_sources.[]', 'current_user.subscription.extras_enabled', function() {
    return symbol_library_options(this.get('current_user'));
  }),

  user_board: observer('currently_selected_id', 'model.known_supervisees', function() {
    this.load_selected_user(true);
  }),

  // Load the picked person: who the copy is for, the libraries they can use, and where the board sits in their set.
  // `preselect`: also select their preferred library, as a pick does.
  load_selected_user(preselect) {
    this._lookup_preselect = preselect;
    const for_user_id = this.get('currently_selected_id');
    this.set('self_currently_selected', for_user_id === 'self');
    const known = this.get('model.known_supervisees');
    if (known) {
      known.forEach(function(sup) {
        sup.set('currently_selected', for_user_id === sup.id);
      });
    }
    if (for_user_id) {
      const _this = this;
      this.set('loading', true);
      this.set('error', false);
      this.set('current_user', null);
      this.set('in_board_set', null);
      this.set('in_sidebar_set', null);
      this.set('home_board', null);
      const find_user = this.get('store').findRecord('user', for_user_id).then(function(user) {
        if (!user.get('stats')) {
          return user.reload();
        }
        return user;
      });
      find_user.then(function(user) {
        const in_board_set = (user.get('stats.board_set_ids') || []).indexOf(_this.get('model.board.id')) >= 0;
        if (_this.get('isDestroyed') || _this.get('isDestroying')) { return; }
        // Someone else was picked while this lookup ran: that pick's own lookup sets the person.
        if (_this.get('currently_selected_id') !== for_user_id) { return; }
        _this.set('current_user', user);
        if (preselect) {
          // Preselect the preference only when the user can use it; a library missing from the list was
          // submitted anyway and refused by the server without a word.
          _this.set('symbol_library', usable_symbol_library(user, user.get('preferences.preferred_symbols')));
          setTimeout(function() {
            if (_this.get('isDestroyed') || _this.get('isDestroying')) { return; }
            _this.set('symbol_library', usable_symbol_library(user, user.get('preferences.preferred_symbols')));
          }, 100);
        }
        _this.set('loading', false);
        _this.set('in_board_set', !!in_board_set);
        const sidebar_keys = (user.get('preferences.sidebar_boards') || []).map(function(b) { return b.key; });
        if (!in_board_set) {
          sidebar_keys.forEach(function(key) {
            if (!key) { return; }
            LingoLinq.store.findRecord('board', key).then(function(board) {
              if (_this.get('current_user') === user && !_this.get('isDestroyed') && !_this.get('isDestroying')) {
                if (board.get('key') === _this.get('model.board.key')) {
                  _this.set('sidebar_board', true);
                  const sidebar_ids = user.get('stats.sidebar_board_ids') || [];
                  user.set('stats.sidebar_board_ids', [...new Set(sidebar_ids.concat([board.get('id')]))]);
                }
              }
              LingoLinq.Buttonset.load_button_set(board.get('id')).then(function(bs) {
                const board_ids = bs.board_ids_for(board.get('id'));
                if (_this.get('current_user') === user && !_this.get('isDestroyed') && !_this.get('isDestroying')) {
                  const sidebar_ids = user.get('stats.sidebar_board_ids') || [];
                  user.set('stats.sidebar_board_ids', [...new Set(sidebar_ids.concat(board_ids))]);
                  if (board_ids.indexOf(_this.get('model.board.id')) >= 0) {
                    _this.set('in_sidebar_set', true);
                  }
                }
              }, function() {});
            }, function() {});
          });
        }
        _this.set('home_board', user.get('preferences.home_board.id') === _this.get('model.board.id'));
      }, function() {
        if (_this.get('isDestroyed') || _this.get('isDestroying')) { return; }
        if (_this.get('currently_selected_id') !== for_user_id) { return; }
        _this.set('loading', false);
        _this.set('error', true);
      });
    } else {
      this.set('loading', false);
      this.set('error', false);
      this.set('in_board_set', false);
      this.set('in_sidebar_set', false);
      this.set('home_board', false);
    }
  },

  actions: {
    close() {
      // utils/modal, not the service (2026-10-02): its close(false) rejects the open() promise AND
      // clears utils' own `_component_based_template`. The service's close left that set, so is_open()
      // stayed true after the X or Cancel -- and, once Escape and backdrop clicks reach this action
      // (onClose bound in init, above), after those too.
      modal.close(false);
    },
    opening() {
      this.runOpening();
    },
    closing() {},
    more_options() {
      this.set('show_more_options', !this.get('show_more_options'));
    },
    updateSymbolLibrary(id) {
      this.set('symbol_library', id);
    },
    updateTranslateLocale(id) {
      this.set('translate_locale', id);
    },
    updateDefaultLocale(id) {
      this.set('default_locale', id);
    },
    updateCurrentlySelectedId(id) {
      this.set('currently_selected_id', id);
    },
    // "Try Again" after a failed lookup: picking the same person again changes nothing, so the observer would not run.
    retry_user_lookup() {
      this.load_selected_user(!!this._lookup_preselect);
    },
    toggle_board_picker() {
      var now = (window.performance && performance.now) ? performance.now() : Date.now();
      if (this._lastToggleAt != null && (now - this._lastToggleAt) < 250) { return; }
      this._lastToggleAt = now;
      this.toggleProperty('show_board_picker');
    },
    tweakBoard(decision) {
      // The person is still loading ("Checking user..."): a copy now would go to appState.currentUser, not them.
      if (this.get('loading')) { return; }
      if (this.get('model.known_supervisees').length > 0) {
        if (!this.get('currently_selected_id')) {
          return;
        }
      }
      let shares = [];
      if (this.get('self_currently_selected')) {
        (this.get('model.known_supervisees') || []).forEach(function(sup) {
          if (sup.share) {
            shares.push(sup);
          }
        });
      }
      let translate_locale = null;
      if (this.get('translate') && this.get('translate_locale')) {
        translate_locale = this.get('translate_locale');
      }
      let name = this.get('board_name');
      if (this.get('board_prefix') && name.indexOf(this.get('board_prefix')) !== 0) {
        name = this.get('board_prefix') + ' ' + name;
      }
      // The library the server will really apply for this decision: a single-board copy is swapped as the
      // caller (POST /boards/:id/swap_images), every other copy as the selected user (utils/symbol-access.js).
      const lib = library_for_copy(decision, this.get('symbol_library') || 'original', this.get('current_user'), this.get('appState').get('sessionUser'));
      const payload = {
        action: decision,
        copy_board_source: this.get('model.board'),
        user: this.get('current_user'),
        shares: shares,
        board_name: name,
        board_prefix: this.get('board_prefix'),
        symbol_library: lib,
        disconnect: this.get('disconnect'),
        new_owner: this.get('new_owner'),
        make_public: this.get('public'),
        default_locale: this.get('default_locale'),
        translate_locale: translate_locale
      };
      // When the hierarchy loaded on this modal, the second screen can skip
      // its picker and copy the already-selected ids. keep_links / remove_links
      // never use the picker. If load is still in flight or failed, omit the
      // skip flag so copying-board keeps its existing fallback UI. A home copy is the whole set with no picker on
      // either screen, loaded tree or not (#1102).
      const hierarchy = this.get('hierarchy');
      if (decision === 'links_copy_as_home') {
        payload.skip_hierarchy_picker = true;
      } else if (copies_linked_boards(decision) && hierarchy && typeof hierarchy.selected_board_ids === 'function') {
        payload.skip_hierarchy_picker = true;
        payload.board_ids_to_copy = hierarchy.selected_board_ids();
        payload.expand_selected_board_ids_to_copy = !!hierarchy.get('live_links_incomplete');
      }
      this.get('modal').close(payload);
    }
  }
});
import { usable_symbol_library, symbol_library_options, library_for_copy } from '../utils/symbol-access';
