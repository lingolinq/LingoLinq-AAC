import Component from '@ember/component';
import { inject as service } from '@ember/service';
import modal from '../utils/modal';
import i18n from '../utils/i18n';

/* Asked after you change your own password (controllers/user/edit.js). Changing it leaves your other
 * devices signed in; this offers to sign them out. Nothing else in the window does it. */
export default Component.extend({
  modal: service('modal'),
  persistence: service('persistence'),
  tagName: '',
  // null while asking, then 'working', 'done' or 'failed'
  status: null,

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

    var modalService = this.get('modal');
    var template = 'sign-out-devices';
    var options = (modalService && modalService.getSettingsFor && modalService.getSettingsFor(template)) ||
                  (modalService && modalService.settingsFor && modalService.settingsFor[template]) ||
                  this.get('model') || {};
    this.set('model', options);
  },

  actions: {
    close() {
      this.get('modal').close();
    },
    opening() {},
    closing() {},
    sign_out() {
      var _this = this;
      if(_this.get('status') == 'working') { return; }
      // The button pressed goes away. The keyboard moves to the title, where a held Enter presses nothing.
      var title = document.getElementById('sign-out-devices-title');
      if(title) { title.focus(); }
      _this.set('status', 'working');
      var finish = function(status) {
        if(_this.isDestroyed || _this.isDestroying) {
          // Closed before the answer came
          if(status == 'failed') { modal.error(i18n.t('sign_out_devices_failed_closed', "Some of your devices may still be signed in. You can remove them in My Devices, on your account page."), false, false, {timeout: 8000}); }
          return;
        }
        _this.set('status', status);
      };
      var url = '/api/v1/users/' + _this.get('model.user.user_name') + '/sign_out_other_devices';
      _this.get('persistence').ajax(url, {type: 'POST'}).then(function(res) {
        // `failed` counts devices that may still be signed in; asking again is safe
        finish(res && !res.failed ? 'done' : 'failed');
      }, function() { finish('failed'); });
    }
  },

  didInsertElement() {
    this._super(...arguments);
    var self = this;
    this.onClose = function() { self.send('close'); };
    this.onOpening = function() { self.send('opening'); };
    this.onClosing = function() { self.send('closing'); };
  }
});
