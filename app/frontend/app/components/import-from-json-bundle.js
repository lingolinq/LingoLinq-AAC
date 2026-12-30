import { transferHref, receiveTransfer } from '../utils/private_board_transfer';
import backend_user_id from '../utils/backend_user_id';
import { collectSet } from '../utils/coughdrop_set';
import { directBoardUrl, downloadBoard } from '../utils/open_board_file';
import Component from '@ember/component';
import EmberObject from '@ember/object';
import { computed } from '@ember/object';
import { inject as service } from '@ember/service';
import modalUtil from '../utils/modal';
import editManager from '../utils/edit_manager';
import i18n from '../utils/i18n';
import boardImportNotice, { lostContactMessage } from '../utils/board_import_notice';
import buildEventAction from '../utils/event_action';
import { board_view_route } from '../utils/board_view';

/**
 * Import a linked board set from a JSON bundle (CoughDrop/LingoLinq API export).
 * Uploads the file to remote storage, then POST /api/v1/boards/from_json_bundle?url=...
 */
export default Component.extend({
  boardImportStatus: service('board-import-status'),
  session: service('session'),
  persistence: service('persistence'),
  router: service('router'),
  appState: service('app-state'),
  modal: service('modal'),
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
    // For keydown/drag bindings whose handlers need the raw event and do
    // their own preventDefault (5.12 upgrade #490 dropped it). ctrlAction
    // above is unchanged for clicks.
    this.eventAction = buildEventAction(this);
    this.ctrlActionNoBubble = function(actionName) {
      var bound = Array.prototype.slice.call(arguments, 1);
      return function(event) {
        if (event && event.stopPropagation) { event.stopPropagation(); }
        if (event && event.preventDefault) { event.preventDefault(); }
        self.send.apply(self, [actionName].concat(bound));
      };
    };

    this.set('status', null);
    this.set('fileName', null);
    this.focusSavedExport = () => {
      if (this.get('source') === 'json') { this.fileInputElement()?.focus(); }
    };
    this.restoreChoiceFocus = () => {
      if (this.returnChoice) {
        document.getElementById('import-' + this.returnChoice)?.focus();
        this.returnChoice = null;
      }
    };
  },

  transferBookmark: computed(function() {
    return transferHref();
  }),

  transferAccount() {
    const id = backend_user_id(this.get('appState.sessionUser'));
    return this.get('appState.feature_flags.coughdrop_url_import') &&
      this.get('session.isAuthenticated') && !this.get('session.as_user_id') &&
      id && id === this.get('session.user_id') && id === backend_user_id(this.get('appState.currentUser')) ? id : null;
  },

  coughdropExportScriptUrl: computed(function() {
    if(typeof window === 'undefined') {
      return '';
    }
    return window.location.origin + '/migration/coughdrop-export.js';
  }),

  coughdropExportBookmarkletHref: computed('coughdropExportScriptUrl', function() {
    var scriptUrl = this.get('coughdropExportScriptUrl');
    if(!scriptUrl) {
      return '#';
    }
    var loader = "void(function(){var s=document.createElement('script');s.src=" + JSON.stringify(scriptUrl) + ";(document.body||document.documentElement).appendChild(s);})()";
    return 'javascript:' + loader;
  }),

  coughdropExportBookmarkletInstallerUrl: computed(function() {
    if(typeof window === 'undefined') {
      return '';
    }
    return window.location.origin + '/migration/coughdrop-bookmarklet.html';
  }),

  normalizeBookmarkletUrl(url) {
    if(!url || typeof url !== 'string') {
      return url;
    }
    return url.replace(/^unsafe:/i, '');
  },

  fileInputElement(event) {
    if(event && event.target && event.target.files) {
      return event.target;
    }
    if(typeof document !== 'undefined') {
      return document.getElementById('import_json_bundle_file');
    }
    return null;
  },

  navigateToImportedBoard(board) {
    if(!board || !board.key) { return; }
    modalUtil.close(true);
    editManager.auto_edit(board.id);
    this.appState.set('referenced_board', { id: board.id, key: board.key });
    var parts = (board.key || '').split('/');
    // Debounced "Preparing your Board" mask for the post-import board load.
    this.appState.arm_board_load_overlay(this.get('router'));
    if(parts.length >= 2) {
      // Honor the user's view preference (utils/board_view.js) instead of
      // hardcoding the modern shell — a classic user who creates/imports a board
      // must land on their own board view, not be pushed into modern.
      this.get('router').transitionTo(board_view_route(this.appState.get('effective_view_user')), parts[0], parts.slice(1).join('/'));
    } else {
      this.get('router').transitionTo('board', board.key);
    }
  },

  source: null,
  appSearch: '',
  fromOtherApp: false,
  showTransfer: computed('appState.feature_flags.coughdrop_url_import', 'source', function() {
    return !this.get('appState.feature_flags.coughdrop_url_import') || this.get('source') === 'transfer';
  }),

  showJson: computed('appState.feature_flags.coughdrop_url_import', 'source', 'showDownload', function() {
    return !this.get('appState.feature_flags.coughdrop_url_import') || this.get('source') === 'json' ||
      (this.get('source') === 'transfer' && this.get('showDownload'));
  }),

  matchesCoughDrop: computed('appSearch', function() {
    return 'coughdrop'.includes(this.get('appSearch').toLowerCase().replace(/\s/g, ''));
  }),

  changeSource(source) {
    if (this.get('status.saving') || !this.get('appState.feature_flags.coughdrop_url_import')) { return; }
    const previous = this.get('source');
    if (source === 'file' && previous !== 'json') {
      this.set('fromOtherApp', previous === 'other');
    }
    if (!source) { this.returnChoice = previous; }
    this.setProperties({
      source, appSearch: '', status: null, showDownload: false, fileName: null, selectedFile: null
    });
  },

  willDestroyElement() {
    this.collection?.abort();
    this.bundleReader?.abort();
    this._super(...arguments);
  },

  importOpenBoard(file) {
    if (!file || !/\.(obf|obz)$/i.test(file.name)) {
      this.set('status', { error: i18n.t('open_board_invalid_file', "Choose a board (.obf) or a board set (.obz).") });
      return;
    }
    if (!window.cg?.file_selected) {
      this.set('status', { error: i18n.t('app_not_ready', "App is not ready. Please try again.") });
      return;
    }
    // Use the standard recipient picker, upload and background progress handling.
    const name = file.name.replace(/\.(obf|obz)$/i, extension => extension.toLowerCase());
    const board = name === file.name ? file : new File([file], name, { type: file.type });
    modalUtil.close(true);
    window.cg.file_selected('board', [board]);
  },

  uploadBundle(file, skipped = 0) {
    var _this = this;
    var cg = window.cg;
    if (!cg || !cg.upload_for_processing) {
      this.set('status', { error: i18n.t('app_not_ready', "App is not ready. Please try again.") });
      return;
    }
    _this.set('status', { saving: true });
    var progressor = EmberObject.create();
    const imports = this.boardImportStatus;
    imports.begin(progressor);
    modalUtil.close(true);
    modalUtil.open('importing-boards', progressor);

    cg.upload_for_processing(file, '/api/v1/boards/from_json_bundle', {}, progressor, {
      blob: file
    }).then(function(boards) {
      if (imports.finish(progressor, boards, skipped)) { return; }
      if(boards && boards.error) {
        modalUtil.close();
        if(boards.error.protected) {
          modalUtil.error(i18n.t('protected_import_failed', "Board Import Failed: Protected Materials cannot be imported"));
        } else {
          modalUtil.error(boards.error.message || i18n.t('import_failed', "Import failed"));
        }
        return;
      }

      var first = boards && boards[0];
      var board = first && (first.board || first);
      const partial = boardImportNotice(first, skipped);
      if(board && board.key) {
        _this.navigateToImportedBoard(board);
        if (partial) { modalUtil.notice(partial); }
      } else if(modalUtil.is_open('importing-boards')) {
        modalUtil.close();
        modalUtil.notice(partial || i18n.t('boards_imported', "Board(s) successfully imported!"));
      }
    }, function() {
      if (imports.finish(progressor, null)) { return; }
      if(modalUtil.is_open('importing-boards')) {
        modalUtil.close();
      }
      modalUtil.error(lostContactMessage(progressor) || i18n.t('upload_failed', "Upload failed"));
    });
  },

  actions: {
    toggleDownload() {
      if (this.get('status.saving')) { return; }
      this.toggleProperty('showDownload');
      this.setProperties({ selectedFile: null, fileName: null, status: null });
    },
    dragTransfer(event) {
      const href = this.get('transferBookmark');
      event.dataTransfer.setData('text/uri-list', href);
      event.dataTransfer.setData('text/plain', href);
    },
    explainTransfer(event) {
      event.preventDefault();
      modalUtil.notice(i18n.t('transfer_drag_hint', "Drag Send to LingoLinq to your bookmarks bar. Use the bookmark on your CoughDrop home board."));
    },
    stopTransfer() {
      this.collection?.abort();
      this.set('status', null);
    },
    async startTransfer() {
      if (this.get('status.saving') || this.get('source') !== 'transfer') { return; }
      const owner = this.transferAccount();
      if (!owner) {
        this.set('status', { error: i18n.t('transfer_check_account', "Sign in to your own LingoLinq account to transfer boards.") });
        return;
      }
      const controller = new AbortController();
      this.collection = controller;
      this.set('status', { saving: true, transfer: true, count: 0 });
      const current = () => owner === this.transferAccount();
      let file, skipped = 0;
      try {
        file = await receiveTransfer({
          onSkip: count => { skipped = count; },
          signal: controller.signal, current,
          onStage: stage => {
            if (controller.signal.aborted) { return; }
            const messages = {
              waiting: i18n.t('transfer_still_waiting', "The bookmark has not connected yet. Click Send to LingoLinq in the CoughDrop tab opened here, then return to this tab."),
              connected: i18n.t('transfer_reading_home', "Connected. Reading the home board."),
              media: i18n.t('transfer_checking_media', "Checking pictures and sounds")
            };
            this.set('status.step', messages[stage]);
          },
          progress: count => {
            if (!controller.signal.aborted) { this.set('status', { saving: true, transfer: true, count }); }
          }
        });
        if (controller.signal.aborted) { return; }
        if (!current()) { throw new Error('unavailable'); }
      } catch (error) {
        if (!controller.signal.aborted) {
          if (error.message === 'protected') {
            this.set('status', { error: i18n.t('protected_import_root', "The home board is protected. No boards were imported.") });
            return;
          }
          this.set('status', { error: error.message === 'blocked' ?
            i18n.t('transfer_popup_blocked', "Your browser blocked the new tab. Allow pop-ups for LingoLinq or use the file option below.") :
            i18n.t('transfer_incomplete', "The transfer stopped before upload. Check both accounts and try again, or use the file option below.") });
        }
        return;
      } finally {
        if (this.collection === controller) { this.collection = null; }
      }
      this.uploadBundle(file, skipped);
    },
    chooseSource(source) {
      this.changeSource(source);
    },
    backToSources() {
      const previous = {
        json: 'file', transfer: 'app', other: 'app', file: this.get('fromOtherApp') ? 'other' : null
      };
      this.changeSource(previous[this.get('source')] || null);
    },
    filterApps(event) {
      this.set('appSearch', event.target.value);
    },
    appKey(event) {
      if (event.key === 'Enter' && !event.isComposing && this.get('appSearch').trim()) {
        event.preventDefault();
        this.changeSource(this.get('matchesCoughDrop') ? 'transfer' : 'other');
      }
    },
    openBoardSelected(event) {
      const file = event.target.files?.[0];
      if (file && this.get('appState.feature_flags.coughdrop_url_import') && this.get('source') === 'file' && !this.get('status.saving')) {
        this.importOpenBoard(file);
      }
    },
    async importBoardLink(event) {
      event.preventDefault();
      if (!this.get('appState.feature_flags.coughdrop_url_import') || this.get('source') !== 'link' || this.get('status.saving')) { return; }
      const url = event.currentTarget.elements.boardUrl.value;
      const controller = new AbortController();
      this.collection = controller;
      this.set('status', { saving: true, count: 0 });
      let file, direct, skipped = 0;
      try {
        direct = directBoardUrl(url);
        file = direct ? await downloadBoard(direct, controller.signal) : await collectSet(url, {
          onSkip: count => { skipped = count; },
          signal: controller.signal,
          progress: count => {
            if (!controller.signal.aborted) { this.set('status.count', count); }
          }
        });
      } catch (error) {
        if (controller.signal.aborted) { return; }
        let message = i18n.t('board_source_unavailable', "We couldn't read every board. Check the link and your connection. For private boards, go back and choose In another AAC app. Nothing was uploaded.");
        if (direct) {
          message = error.message === 'limit' ?
            i18n.t('board_source_link_limit', "This file is over 50 MB. Save it to your device, then go back and choose On my computer or device.") :
            i18n.t('board_source_link_failed', "We couldn't open that file. Save the .obf or .obz file, then go back and choose On my computer or device.");
        } else if (error.message === 'invalid') {
          message = i18n.t('open_board_link_invalid', "Paste a direct HTTPS link to an .obf or .obz file, or a public CoughDrop board link.");
        } else if (error.message === 'limit') {
          message = i18n.t('coughdrop_set_limit', "This set exceeds 500 boards or 50 MB. Try a smaller section.");
        } else if (error.message === 'protected') {
          message = i18n.t('protected_import_root', "The home board is protected. No boards were imported.");
        } else if (error.message === 'busy') {
          message = i18n.t('coughdrop_set_busy', "CoughDrop is limiting requests. Try again later.");
        }
        this.set('status', { error: message });
        return;
      } finally {
        this.collection = null;
      }
      if (controller.signal.aborted || !this.get('appState.feature_flags.coughdrop_url_import') || this.get('source') !== 'link') { return; }
      if (direct) {
        this.importOpenBoard(file);
      } else {
        this.uploadBundle(file, skipped);
      }
    },
    close() {
      this.collection?.abort();
      this.bundleReader?.abort();
      this.get('modal').close();
    },
    opening() {
      this.get('modal').setComponent(this);
    },
    fileSelected(event) {
      var input = this.fileInputElement(event);
      var file = input && input.files && input.files[0];
      this.setProperties({ fileName: file?.name || null, status: null, selectedFile: file || null });
    },
    preventBookmarkletClick(event) {
      event?.preventDefault();
      modalUtil.notice(i18n.t('coughdrop_export_drag_help', "Drag this button to your bookmarks bar. Do not click it here — use it on CoughDrop while viewing your home board."));
    },
    dragBookmarklet(event) {
      var href = this.normalizeBookmarkletUrl(this.get('coughdropExportBookmarkletHref'));
      if(!href || href === '#' || !event || !event.dataTransfer) {
        return;
      }
      event.dataTransfer.setData('text/uri-list', href);
      event.dataTransfer.setData('text/plain', href);
    },
    openBookmarkletInstaller() {
      var url = this.get('coughdropExportBookmarkletInstallerUrl');
      if(url) {
        window.open(url, '_blank', 'noopener');
      }
    },
    copyCoughdropExportBookmarklet() {
      var href = this.normalizeBookmarkletUrl(this.get('coughdropExportBookmarkletHref'));
      if(!href || href === '#') {
        return;
      }
      if(navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(href).then(function() {
          modalUtil.notice(i18n.t('coughdrop_export_copied', "Bookmark link copied. Create a new bookmark and paste the copied text as the web address."));
        }, function() {
          modalUtil.error(i18n.t('coughdrop_export_copy_failed', "Could not copy to the clipboard."));
        });
      } else {
        modalUtil.notice(i18n.t('coughdrop_export_drag_help', "Drag this button to your bookmarks bar. Do not click it here — use it on CoughDrop while viewing your home board."));
      }
    },
    importFromJsonBundle() {
      if (this.get('status.saving')) { return; }
      var _this = this;
      var file = this.get('selectedFile');
      if(!file) {
        var input = this.fileInputElement();
        file = input && input.files && input.files[0];
      }
      if(!file) {
        this.set('status', { error: i18n.t('json_bundle_required', "Please choose an export file.") });
        return;
      }

      this.set('status', { saving: true });
      var reader = new FileReader();
      this.bundleReader = reader;
      reader.onloadend = () => {
        if (this.bundleReader === reader) { this.bundleReader = null; }
      };
      reader.onload = function(loadEvent) {
        try {
          var bundle = JSON.parse(loadEvent.target.result);
          if(!bundle || !Array.isArray(bundle.boards) || bundle.boards.length === 0) {
            _this.set('status', { error: i18n.t('invalid_json_bundle', "The selected file is not a valid board export.") });
            return;
          }
        } catch(e) {
          _this.set('status', { error: i18n.t('invalid_json_bundle', "The selected file is not a valid board export.") });
          return;
        }

        _this.uploadBundle(file);
      };
      reader.onerror = function() {
        _this.set('status', { error: i18n.t('invalid_json_bundle', "The selected file is not a valid board export.") });
      };
      reader.readAsText(file);
    }
  },

  didInsertElement() {
    this._super(...arguments);
    var self = this;
    this.onClose = function() { self.send('close'); };
    this.onOpening = function() { self.send('opening'); };
  },
});
