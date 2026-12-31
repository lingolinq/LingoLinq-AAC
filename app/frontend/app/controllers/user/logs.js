import Controller from '@ember/controller';
import { later as runLater } from '@ember/runloop';
import $ from 'jquery';
import modal from '../../utils/modal';
import i18n from '../../utils/i18n';
import contentGrabbers from '../../utils/content_grabbers';
import app_state from '../../utils/app_state';
import EmberObject from '@ember/object';
import { observer } from '@ember/object';
import { computed } from '@ember/object';
import { alias, reads } from '@ember/object/computed';
import LingoLinq from '../../app';
import evaluation from '../../utils/eval';
import { inject as service } from '@ember/service';

export default Controller.extend({
  appState: service('app-state'),
  session: service('session'),
  // Alias for template compatibility (template uses this.app_state)
  app_state: alias('appState'),
  router: service('router'),
  store: service(),
  /* `nav` is NOT a filter — it records which menu the user arrived through, so
     templates/user.hbs can keep the home pill-nav on screen instead of swapping to the
     account nav (see `homeNavContext` on controllers/user.js). It lives in the URL rather
     than in transient state so a reload, a bookmark or the back button all keep the nav the
     user was actually using. Declared here because a query param Ember does not know about
     is dropped from the URL on the next transition.
     NOTE it is deliberately absent from `filtered_results` below: it does not narrow the
     result set, and counting it as a filter would show a spurious "(filtered) clear filter"
     on a page the user simply navigated to. */
  queryParams: ['type', 'start', 'end', 'highlighted', 'device_id', 'location_id', 'nav'],
  user: reads('model'),
  reset_params: function() {
    var _this = this;
    _this.set('model', {});
    this.get('queryParams').forEach(function(param) {
      _this.set(param, null);
    });
    /* NOTHING IS PUT BACK HERE. This used to end `this.set('type', 'note')`, which was a
       retarget of a value the loop above had ALREADY nulled -- `type` is in `queryParams`
       -- so it parked a NON-DEFAULT value on the controller every time the page was left.
       Ember query params are sticky: the controller's value hydrates the next NAMED
       transition that does not state one, so "messages only" leaked into every un-queried
       arrival. Four of them exist: the account rail's Logs row (components/account-rail.hbs,
       no @query), components/dashboard/classic-view.js#load_sessions,
       controllers/user/board-detail.js (the menu's `sessions` item), and
       components/eval-quick-screen.js after saving an eval. All four want the FULL log.
       Measured before the fix, in-app clicks only: rail Logs landed on
       `/{u}/logs?type=note`, a query string no link contains, and the mark-as-read block
       below (gated on `type == 'note'` alone) fired a `user.save()` nobody asked for.
       The declared default is `type: null` just below, and a fresh session was always
       correct -- this makes every later visit behave like the first.
       URL transitions (bookmark, reload, typed address, Back) never hydrated and were never
       affected; only named in-app transitions and <LinkTo> hrefs were.
       The line dated to the first public commit -- inherited, never revisited here. */
  },
  filtered_results: computed('start', 'end', 'device_id', 'location_id', function() {
    return !!(this.get('start') || this.get('end') || this.get('device_id') || this.get('location_id'));
  }),
  type: null,
  nav: null,
  start: null,
  end: null,
  device_id: null,
  location_id: null,
  title: computed('model.user_name', function() {
    return "Logs for " + this.get('model.user_name');
  }),
  refresh_on_params_change: observer(
    'type',
    'start',
    'end',
    'device_id',
    'location_id',
    'highlighted',
    function() {
      this.send('refresh');
    }
  ),
  messages_only: computed('type', function() {
    return this.get('type') == 'note';
  }),
  logging_cutoff_seconds: computed('meta.logging_cutoff_min', function() {
    var cutoff = this.get('meta.logging_cutoff_min') *  60 * 60;
    return cutoff;
  }),
  all_logs: computed('type', 'filtered_results', 'highlighted', function() {
    return !this.get('filtered_results') && (!this.get('type') || this.get('type') == 'all') && this.get('highlighted') != '1';
  }),
  pending_eval: computed('logs', 'model.id', function() {
    var user_id = this.get('model.id');
    var user_name = this.get('model.user_name');
    var assessment = evaluation.last_assessment_from_memory(user_id, user_name) || {};
    var saved = false;
    var _this = this;
    var logs = _this.get('logs');
    if (!Array.isArray(logs)) {
      logs = [];
    }
    logs.forEach(function(log) {
      var evalData = log.get('evaluation');
      if (assessment.uid && evalData && evalData.uid == assessment.uid) {
        saved = true;
        evaluation.clear_last_assessment_memory(user_id, user_name);
      }
    });
    if (!saved && assessment.uid) {
      return assessment;
    }
  }),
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
  },

  actions: {
    obl_export: function() {
      modal.open('download-log', {user: this.get('model')});
    },
    recordNote: function(type) {
      var _this = this;
      var user = this.get('model');
      modal.open('record-note', {note_type: type, user: user}).then(function() {
        _this.send('refresh');
      });
    },
    quick_assessment: function() {
      var _this = this;
      app_state.check_for_currently_premium(_this.get('model'), 'quick_assessment').then(function() {
        modal.open('quick-assessment', {user: _this.get('model')}).then(function() {
          _this.send('refresh');
        });
      }, function() { });
    },
    update_logging_code: function() {
      var code = this.get('logging_code');
      var now = (new Date()).getTime();
      var codes = LingoLinq.session.get('logging_codes') || [];
      var _this = this;
      codes = codes.filter(function(c) { return !same_person(c.user_id, _this.get('model'), app_state.get('sessionUser')); }); // an older entry may hold 'self'
      codes.push({
        user_id: backend_user_id(_this.get('model')), // the server reads X-Logging-Code-For-<global id> (logs_controller.rb)
        code: code,
        timestamp: now
      });
      LingoLinq.session.set('logging_codes', codes);
      this.send('refresh');
    },
    refresh: function() {
      var model_id = this.get('model.id');
      if(!model_id) { return; }
      // Skip if user_id is 'cache' or starts with 'cache:' (from boards cache endpoint)
      if(model_id == 'cache' || model_id.toString().match(/^cache:/)) {
        return;
      }
      var controller = this;
      if(this.get('type') == 'all') { this.set('type', null); }
      var args = {user_id: model_id};
      if(this.get('type') && this.get('type') != 'all') {
        args.type = this.get('type');
      }
      if(this.get('highlighted') == '1') {
        args.highlighted = true;
      }
      if(this.get('start')) { args.start = this.get('start'); }
      if(this.get('end')) { args.end = this.get('end'); }
      if(this.get('device_id')) { args.device_id = this.get('device_id'); }
      if(this.get('location_id')) { args.location_id = this.get('location_id'); }

      this.set('logs', {loading: true});

      this.store.query('log', args).then(function(list) {
        controller.set('logs', list.slice());
        var meta = $.extend({}, list.meta);
        controller.set('meta', meta);
        // weird things happen if we try to observe meta.next_url, it stops
        // updating on subsequent requests.. hence this setter.
        controller.set('more_available', !!meta.next_url);

        if(controller.get('type') == 'note' && controller.get('model')) {
          var user = controller.get('model');
          var log = controller.get('logs')[0];
          if(log && log.get('time_id') && user.get('last_message_read') != log.get('time_id')) {
            // TODO: there's a reloadRecord error happening here without the timeout,
            // you should probably figure out the root issue
            runLater(function() {
              user.set('last_message_read', log.get('time_id'));
              user.save().then(null, function() { });
            }, 1000);
          }
        }
      }, function() {
        controller.set('logs', {error: true});
      });
    },
    more: function() {
      var _this = this;
      if(this.get('more_available')) {
        var model_id = this.get('model.id');
        // Skip if user_id is 'cache' or starts with 'cache:' (from boards cache endpoint)
        if(!model_id || model_id == 'cache' || model_id.toString().match(/^cache:/)) {
          return;
        }
        var meta = this.get('meta');
        var args = {user_id: model_id, per_page: meta.per_page, offset: (meta.offset + meta.per_page)};
        if(this.get('type') && this.get('type') != 'all') {
          args.type = this.get('type');
        }
        if(this.get('start')) { args.start = this.get('start'); }
        if(this.get('end')) { args.end = this.get('end'); }
        if(this.get('device_id')) { args.device_id = this.get('device_id'); }
        if(this.get('location_id')) { args.location_id = this.get('location_id'); }
        var find = this.store.query('log', args);
        find.then(function(list) {
          _this.set('logs', _this.get('logs').concat(list.slice()));
          var meta = $.extend({}, list.meta);
          _this.set('meta', meta);
          _this.set('more_available', !!meta.next_url);
        }, function() { });
      }
    },
    clearLogs: function() {
      modal.open('confirm-delete-logs', {user: this.get('model')});
    },
    generate: function() {
      var _this = this;
      modal.open('modals/manual-log', {external_device: !!_this.get('model.external_device')}).then(function(res) {
        if(res && res.words && res.words.length > 0 && res.date) {
          var file = LingoLinq.Log.generate_obf(res.words, res.date);
          _this.send('import', file);
        }
      }, function() { });
    },
    import: function(file) {
      var _this = this;
      var log_type = 'unspecified';
      var user_id = _this.get('model.id');
      LingoLinq.Log.import(file, log_type, user_id).then(function(logs) {
        // changing page closes any dialog, so not while the person has one open
        if(logs.length == 1 && !modal.is_open()) {
          _this.router.transitionTo('user.log', _this.get('model.user_name'), logs[0]);
        } else {
          _this.send('refresh');
          modal.success(i18n.t('logs_imported', "Your logs have been imported!"));
        }
      }, function(err) {
        modal.error(i18n.t('log_import_failed', "There was an unexpected error importing the specified logs"));
      });
    }
  }
});
import backend_user_id, { same_person } from '../../utils/backend_user_id';
