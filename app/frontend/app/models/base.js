import Model, { attr } from '@ember-data/model';
import { computed } from '@ember/object';
import { inject as service } from '@ember/service';
import RSVP from 'rsvp';
import persistence from '../utils/persistence';

/** Ember Data model name for force_reload keys and tmp→server saves. */
function modelNameForRecord(record) {
  if (record._internalModel && record._internalModel.modelName) {
    return record._internalModel.modelName;
  }
  if (typeof record.modelName === 'string') {
    return record.modelName;
  }
  if (record.constructor && record.constructor.modelName) {
    return record.constructor.modelName;
  }
  return null;
}

/** Scalar attrs including unsaved edits — same scope as legacy _internalModel._attributes. */
function attributeValuesForRecord(record) {
  var attrs = {};
  record.eachAttribute(function(name) {
    attrs[name] = record.get(name);
  });
  return attrs;
}

const BaseModel = Model.extend({
  appState: service('app-state'),
  // `options` go to Ember Data's reload; the sync passes adapterOptions (services/persistence.js board_lookup).
  reload: function(ignore_local, options) {
    if(ignore_local === false) {
      persistence.force_reload = null;
    } else if(!(options && options.adapterOptions && options.adapterOptions.sync_reload)) { // the sync asks per request, not through this one shared key
      var modelName = modelNameForRecord(this);
      if(modelName) {
        persistence.force_reload = modelName + "_" + this.get('id');
      }
    }
    return options ? this._super(options) : this._super();
  },
  retrieved: attr('number'),
  fresh: computed('retrieved', 'appState.refresh_stamp', function() {
    var retrieved = this.get('retrieved');
    if (!retrieved) { return false; }
    var refresh = this.get('appState.refresh_stamp');
    if (refresh && refresh > retrieved) {
      return false;
    }
    var now = (new Date()).getTime();
    return (now - retrieved) < (5 * 60 * 1000);
  }),
  really_fresh: computed('retrieved', 'appState.short_refresh_stamp', function() {
    var retrieved = this.get('retrieved');
    var now = (new Date()).getTime();
    return (now - retrieved) < (30 * 1000);
  }),
  save: function() {
    // TODO: this causes a difficult constraint, because you need to use the result of the
    // promise instead of the original record you were saving in any results, just in case
    // the record object changed. It's not ideal, but we have to do something because DS gets
    // mad now if the server returns a different id, and we use a temporary id when persisted
    // locally.
    if(this.id && this.id.match(/^tmp[_/]/) && persistence.get('online')) {
      var tmp_id = this.id;
      var tmp_key = this.get('key');
      var type = modelNameForRecord(this);
      if(!type) {
        return this._super(...arguments);
      }
      var attrs = attributeValuesForRecord(this);
      var rec = this.store.createRecord(type, attrs);
      rec.tmp_key = tmp_key;
      return rec.save().then(function(result) {
        return persistence.remove(type, {}, tmp_id).then(function() {
          return RSVP.resolve(result);
        }, function() {
          return RSVP.reject({error: "failed to remove temporary record"});
        });
      });
    }
    // Arguments forwarded so `save({adapterOptions})` reaches Ember Data (utils/preference_save.js).
    return this._super(...arguments);
  }
});

export default BaseModel;
