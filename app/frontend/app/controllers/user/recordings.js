import Controller from '@ember/controller';
import i18n from '../../utils/i18n';
import capabilities from '../../utils/capabilities';
import contentGrabbers from '../../utils/content_grabbers';
import modal from '../../utils/modal';
import Utils from '../../utils/misc';
import LingoLinq from '../../app';
import { computed } from '@ember/object';
import { inject as service } from '@ember/service';
import { alias } from '@ember/object/computed';

export default Controller.extend({
  appState: service('app-state'),
  session: service('session'),
  // Alias for template compatibility (template uses this.app_state)
  app_state: alias('appState'),
  load_recordings: function() {
    var _this = this;
    // The controller outlives the page, so a load for the person who was open before can still be running. Only the
    // latest load may change the list.
    var load = {};
    _this.latest_load = load;
    var show = function(recordings) {
      if(_this.latest_load === load) { _this.set('recordings', recordings); }
    };
    show({loading: true});
    Utils.all_pages('sound', {user_id: this.get('model.id')}, show).then(function(recordings) {
      load.finished = true;
      show(recordings);
    }, function(err) {
      load.finished = true;
      show({error: true});
    });
  },
  remove_recording: function(sound) {
    var recordings = this.get('recordings');
    if(this.latest_load && !this.latest_load.finished) {
      // Pages are asked for by position, so the ones still to come would each skip a recording.
      this.load_recordings();
    } else if(Array.isArray(recordings)) {
      this.set('recordings', recordings.filter(function(r) { return r !== sound; }));
    }
    // The button that opened the dialog goes with its row, so the keyboard focus would be lost.
    window.requestAnimationFrame(function() {
      var title = document.querySelector('.md-recordings__title');
      if(title && (!document.activeElement || document.activeElement === document.body)) { title.focus({preventScroll: true}); }
    });
  },
  filtered_recordings: computed('recordings', 'search_string', function() {
    var recordings = this.get('recordings');
    var str = this.get('search_string');
    var re = new RegExp(str, 'i');
    var res = recordings;
    if(str) {
      res = recordings.filter(function(r) { return r.get('search_string').match(re); });
    }
    return res;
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
    play_audio: function(sound) {
      contentGrabbers.soundGrabber.play_audio(sound);
    },
    edit_sound: function(sound) {
      // Nothing to load again: the row shows this same recording. Cancel rejects.
      modal.open('edit-sound', {sound: sound}).then(null, function() { });
    },
    delete_sound: function(sound) {
      var _this = this;
      modal.open('confirm-delete-sound', {sound: sound}).then(function(res) {
        if(res && res.deleted) { _this.remove_recording(sound); }
      }, function() { });
    },
    record_sound: function() {
      var _this = this;
      // A sound can be saved inside the dialog before Escape rejects the promise.
      var reload = function() { _this.load_recordings(); };
      modal.open('batch-recording', {user: this.get('model'), recordings: null, single: true}).then(reload, reload);
    },
    batch_recording: function() {
      var rec = null;
      if(this.get('recordings.length') > 0) {
        rec = this.get('recordings');
      }
      var _this = this;
      var reload = function() { _this.load_recordings(); };
      modal.open('batch-recording', {user: this.get('model'), recordings: rec}).then(reload, reload);
    }
  }
});
