import { later as runLater } from '@ember/runloop';
import { attr } from '@ember-data/model';
import BaseModel from './base';
import LingoLinq from '../app';
import persistence from '../utils/persistence';
import { computed } from '@ember/object';

LingoLinq.Utterance = BaseModel.extend({
  button_list: attr('raw'),
  sentence: attr('string'),
  link: attr('string'),
  reply_code: attr('string'),
  user_id: attr('string'),
  image_url: attr('string'),
  large_image_url: attr('string'),
  timestamp: attr('number'),
  private_only: attr('boolean'),
  permissions: attr('raw'),
  prior: attr('raw'),
  user: attr('raw'),
  show_user: attr('boolean'),
  // A shared sentence is stored and shown to others (app/models/utterance.rb uses the first button's picture), so
  // its pictures and sounds must carry no device address and no data: copy (utils/device_address.js). A device
  // address maps back to its remote address through persistence.url_cache, or is dropped.
  assert_remote_urls: function() {
    var image_url = this.get('image_url');
    if(is_device_address(image_url)) {
      this.set('image_url', shareable_address(image_url, persistence));
    }
    var list = this.get('button_list');
    if(Array.isArray(list)) {
      this.set('button_list', list.map(function(btn) {
        return without_device_addresses(btn, persistence);
      }));
    }
  },



  best_image_url: computed('image_url', 'large_image_url', function() {
    return this.get('large_image_url') || this.get('image_url');
  }),
  check_for_large_image_url: function() {
    if(this.isDestroyed || this.isDestroying) { return false; }
    var attempt = this.get('large_image_attempt') || 1;
    var _this = this;
    if(_this.get('permissions.edit') && !_this.get('large_image_url') && attempt < 15) {
      runLater(function() {
        if(_this.isDestroyed || _this.isDestroying) { return; }
        _this.set('large_image_attempt', attempt + 1);
        _this.reload().then(function() {
          if(_this.isDestroyed || _this.isDestroying) { return; }
          _this.check_for_large_image_url();
        });
      }, attempt * 500);
      return true;
    } else {
      return false;
    }
  },
});

export default LingoLinq.Utterance;
import { is_device_address, shareable_address, without_device_addresses } from '../utils/device_address';
