import Component from '@ember/component';
import { inject as service } from '@ember/service';
import { set as emberSet, get as emberGet } from '@ember/object';
import modal from '../utils/modal';

/**
 * Device Settings modal (Phase 2).
 */
export default Component.extend({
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
    this.ctrlActionNoBubble = function(actionName) {
      var bound = Array.prototype.slice.call(arguments, 1);
      return function(event) {
        if (event && event.stopPropagation) { event.stopPropagation(); }
        if (event && event.preventDefault) { event.preventDefault(); }
        self.send.apply(self, [actionName].concat(bound));
      };
    };

    const modalService = this.get('modal');
    const template = 'device-settings';
    const options = (modalService && modalService.getSettingsFor && modalService.getSettingsFor(template)) ||
                    (modalService && modalService.settingsFor && modalService.settingsFor[template]) ||
                    this.get('model') || {};
    this.set('model', options);
    // A question left open when the window was last closed
    this.send('confirm_remove_device', null);
  },

  actions: {
    close() {
      this.get('modal').close();
    },
    opening() {},
    closing() {},
    // Asks before removing the device with this id; null stops asking
    confirm_remove_device(id) {
      (this.get('model.devices') || []).forEach(function(d) {
        emberSet(d, 'confirming_remove', id != null && d.id === id);
        emberSet(d, 'remove_failed', false);
      });
    },
    remove_device(id) {
      const user = this.get('model');
      const device = (user.get('devices') || []).find(function(d) { return d.id === id; });
      if (!device || device.removing) { return; }
      emberSet(device, 'removing', true);
      emberSet(device, 'remove_failed', false);
      user.remove_device(id).catch(function() {
        emberSet(device, 'removing', false);
        emberSet(device, 'remove_failed', true);
      });
    },
    rename_device(id) {
      const list = [];
      (this.get('model.devices') || []).forEach(function(d) {
        emberSet(d, 'renaming', false);
        if (d.new_name) {
          emberSet(d, 'name', d.new_name);
        }
        if (id != null && d.id === id) {
          emberSet(d, 'renaming', true);
          emberSet(d, 'new_name', d.name);
        }
        list.push(d);
      });
      this.set('model.devices', list);
    },
    update_device() {
      const device = (this.get('model.devices') || []).find(function(d) { return emberGet(d, 'renaming') === true; });
      if (device) {
        const user = this.get('model');
        user.rename_device(device.id, device.new_name);
        this.send('rename_device', null);
      }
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
