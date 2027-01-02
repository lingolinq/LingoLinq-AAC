import Component from '@ember/component';
import { inject as service } from '@ember/service';
import { computed, observer } from '@ember/object';
import { htmlSafe } from '@ember/template';
import modal from '../utils/modal';
import i18n from '../utils/i18n';
import progress_tracker from '../utils/progress_tracker';

const LINK_EXPIRY_MS = 55 * 60 * 1000;

/**
 * Download/Print Board modal (Phase 2).
 */
export default Component.extend({
  modal: service('modal'),
  appState: service('app-state'),
  persistence: service('persistence'),
  tagName: '',
  link_expired: false,
  last_download_decision: null,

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
    const template = 'download-board';
    const options = (modalService && modalService.getSettingsFor && modalService.getSettingsFor(template)) ||
                    (modalService && modalService.settingsFor && modalService.settingsFor[template]) ||
                    this.get('model') || {};
    this.set('model', options);
    this.set('progress', null);
    this.set('track_id', null);
    this.set('link_expired', false);
    this.set('last_download_decision', null);
    this._linkExpiryTimer = null;
    this._linkExpiryDeadline = null;
    this._onDownloadVisibility = null;
    const appState = this.get('appState');
    const pos = appState.get('currentUser.preferences.preferences.device.button_text_position');
    this.set('text_below', pos === 'bottom');
    const bg = appState.get('currentUser.preferences.preferences.symbol_background');
    this.set('white_background', bg === 'white');
    if (this.get('persistence.online')) {
      this.send('startDownload');
    }
  },

  pdf_download: computed('model.type', function() {
    return this.get('model.type') === 'pdf';
  }),
  obf_download: computed('model.type', function() {
    return this.get('model.type') === 'obf';
  }),
  pending: computed('progress.status', function() {
    return this.get('progress.status') === 'pending';
  }),
  started: computed('progress.status', function() {
    return this.get('progress.status') === 'started';
  }),
  finished: computed('progress.status', function() {
    return this.get('progress.status') === 'finished';
  }),
  errored: computed('progress.status', function() {
    return this.get('progress.status') === 'errored';
  }),
  minutes_estimate: computed('progress.minutes_estimate', function() {
    return this.get('progress.minutes_estimate') || 5;
  }),
  status_message: computed('progress.status', 'progress.sub_status', function() {
    return progress_tracker.status_text(this.get('progress.status'), this.get('progress.sub_status'));
  }),
  error_detail: computed('progress.result', function() {
    const result = this.get('progress.result');
    if (!result) { return null; }
    if (typeof result === 'string') { return result; }
    return result.error || null;
  }),
  num_percent: computed('progress.percent', function() {
    return Math.round(100 * (this.get('progress.percent') || 0));
  }),
  num_style: computed('num_percent', function() {
    return htmlSafe('width: ' + this.get('num_percent') + '%;');
  }),
  multi_download_type: computed('model.type', 'model.has_links', function() {
    return this.get('model.type') !== 'pdf' && this.get('model.has_links');
  }),
  single_download_type: computed('model.type', 'model.has_links', function() {
    return this.get('model.type') !== 'pdf' && !this.get('model.has_links');
  }),

  watch_download_finished: observer('finished', function() {
    if (this.get('isDestroyed') || this.get('isDestroying')) { return; }
    if (this.get('finished')) {
      this.scheduleLinkExpiry();
    } else {
      this.clearLinkExpiryTimer();
      this.set('link_expired', false);
    }
  }),

  clearLinkExpiryTimer() {
    if (this._linkExpiryTimer) {
      clearTimeout(this._linkExpiryTimer);
      this._linkExpiryTimer = null;
    }
    this._linkExpiryDeadline = null;
    if (this._onDownloadVisibility) {
      document.removeEventListener('visibilitychange', this._onDownloadVisibility);
      this._onDownloadVisibility = null;
    }
  },

  expireDownloadLink() {
    if (this.get('isDestroyed') || this.get('isDestroying')) { return; }
    this.clearLinkExpiryTimer();
    this.set('link_expired', true);
  },

  checkLinkExpiry() {
    if (!this._linkExpiryDeadline) { return; }
    if (Date.now() >= this._linkExpiryDeadline) {
      this.expireDownloadLink();
    }
  },

  scheduleLinkExpiry() {
    const self = this;
    this.clearLinkExpiryTimer();
    const finishedAt = this.get('progress.finished_at');
    const parsed = finishedAt ? Date.parse(finishedAt) : NaN;
    const readyAt = isNaN(parsed) ? Date.now() : parsed;
    const remaining = LINK_EXPIRY_MS - (Date.now() - readyAt);
    if (remaining <= 0) {
      this.set('link_expired', true);
      return;
    }
    this.set('link_expired', false);
    this._linkExpiryDeadline = Date.now() + remaining;
    this._onDownloadVisibility = function() {
      if (!self || self.isDestroyed || self.isDestroying) { return; }
      self.checkLinkExpiry();
    };
    document.addEventListener('visibilitychange', this._onDownloadVisibility);
    this._linkExpiryTimer = setTimeout(function() {
      self._linkExpiryTimer = null;
      if (!self || self.isDestroyed || self.isDestroying) { return; }
      self.expireDownloadLink();
    }, remaining);
  },

  willDestroy() {
    this.clearLinkExpiryTimer();
    this._super(...arguments);
  },

  actions: {
    close() {
      this.clearLinkExpiryTimer();
      progress_tracker.untrack(this.get('track_id'));
      this.get('modal').close();
    },
    opening() {},
    closing() {},
    restartDownload() {
      this.send('startDownload', this.get('last_download_decision'));
    },
    startDownload(decision) {
      if (decision || (!this.get('model.has_links') && this.get('download_type'))) {
        this.set('last_download_decision', decision);
        this.clearLinkExpiryTimer();
        this.set('link_expired', false);
        let type = this.get('model.type');
        if (decision === 'all' && type === 'obf') { type = 'obz'; }
        let url = '/api/v1/boards/' + this.get('model.id') + '/download?type=' + type + '&include=' + decision;
        if (!this.get('include_header') && !this.get('download_type')) {
          url = url + '&headerless=1';
        }
        if (!this.get('text_below') && !this.get('download_type')) {
          url = url + '&text_on_top=1';
        }
        if (!this.get('white_background') && !this.get('download_type')) {
          url = url + '&transparent_background=1';
        }
        const appState = this.get('appState');
        if (appState.get('currentUser.preferences.device.button_text_position') === 'text_only') {
          url = url + '&text_only=1';
        }
        const style = appState.get('currentUser.preferences.device.button_style');
        if (style) {
          url = url + '&font=' + (style.replace(/(_caps|_small)$/, '') || '');
          if ((style || '').match(/_caps/)) {
            url = url + '&text_case=upper';
          } else if ((style || '').match(/_small/)) {
            url = url + '&text_case=lower';
          }
        }
        const _this = this;
        this.set('progress', { status: 'pending' });
        this.get('persistence').ajax(url, { type: 'POST' }).then(function(data) {
          const track_id = progress_tracker.track(data.progress, function(progress) {
            _this.set('progress', progress);
          });
          _this.set('track_id', track_id);
        }, function() {
          _this.set('progress', {
            status: 'errored',
            result: i18n.t('Download failed unexpectedly', "board_download_failed")
          });
        });
      }
    },
    set_attribute(attr, val) {
      this.set(attr, val);
    }
  },

  didInsertElement() {
  this._super(...arguments);
  var self = this;
    this.onClose = function() { self.send('close'); };
    this.onOpening = function() { self.send('opening'); };
    this.onClosing = function() { self.send('closing'); };
},

});
