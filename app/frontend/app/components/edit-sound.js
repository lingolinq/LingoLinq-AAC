import Component from '@ember/component';
import { inject as service } from '@ember/service';
import modal from '../utils/modal';
import persistence from '../utils/persistence';

/**
 * Edit a recording's name and transcription, from User Recordings (controllers/user/recordings.js).
 * The fields change a copy, so the list behind the dialog shows only what is saved.
 */
export default Component.extend({
  modal: service('modal'),
  tagName: '',

  init() {
    this._super(...arguments);
    var self = this;
    this.ctrlAction = function(actionName) {
      return function(event) {
        if (event && event.preventDefault) { event.preventDefault(); }
        self.send(actionName);
      };
    };
    var options = this.get('modal').getSettingsFor('edit-sound') || {};
    this.set('model', options);
    this.set('name', options.sound && options.sound.get('name'));
    this.set('transcription', options.sound && options.sound.get('transcription'));
  },

  actions: {
    close() {
      if (this.get('status.saving')) { return; }
      modal.close(false);
    },
    save() {
      if (this.get('status.saving')) { return; }
      if (!persistence.get('online')) {
        this.set('status', { offline: true });
        return;
      }
      var _this = this;
      var sound = this.get('model.sound');
      this.set('status', { saving: true });
      sound.setProperties({ name: this.get('name'), transcription: this.get('transcription') });
      return sound.save().then(function() {
        // Leaving the page closes the dialog first, and modal.close would then close whatever is open by now.
        if (_this.isDestroyed || _this.isDestroying) { return; }
        modal.close({ updated: true });
      }, function() {
        sound.rollbackAttributes(); // also when the dialog is gone
        if (_this.isDestroyed || _this.isDestroying) { return; }
        _this.set('status', { error: true });
      });
    }
  }
});
