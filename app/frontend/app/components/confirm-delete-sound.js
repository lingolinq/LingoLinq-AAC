import Component from '@ember/component';
import { inject as service } from '@ember/service';
import modal from '../utils/modal';
import persistence from '../utils/persistence';
import { is_not_found } from '../utils/not_found';

/**
 * Confirm deleting a recording, from User Recordings (controllers/user/recordings.js).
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
    this.set('model', this.get('modal').getSettingsFor('confirm-delete-sound') || {});
  },

  actions: {
    close() {
      if (this.get('status.deleting')) { return; }
      modal.close(false);
    },
    delete_sound() {
      if (this.get('status.deleting')) { return; }
      // A deletion made offline is reported as done, but the next sync drops it without telling the server.
      if (!persistence.get('online')) {
        this.set('status', { offline: true });
        return;
      }
      var _this = this;
      var sound = this.get('model.sound');
      this.set('status', { deleting: true });
      sound.deleteRecord();
      return sound.save().then(function() {
        return true;
      }, function(err) {
        // Also when the dialog is gone: a recording still marked as deleted would be deleted by its next save.
        sound.rollbackAttributes();
        // A delete whose answer was lost is sent again (utils/extras.js), and the second one finds nothing.
        return is_not_found(err);
      }).then(function(deleted) {
        // Leaving the page closes the dialog first, and modal.close would then close whatever is open by now.
        if (_this.isDestroyed || _this.isDestroying) { return; }
        if (deleted) {
          modal.close({ deleted: true });
        } else {
          _this.set('status', { error: true });
        }
      });
    }
  }
});
