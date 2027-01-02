import persistence from './persistence';

/* Saves a record with values that are an instruction to the server (add this person, remove that one), then forgets
   them. A save sends every attribute, so anything left on the record would go out again with the next save. */
export default function save_once(record, instruction) {
  // Offline, a save of a room or an organization resolves as done but no sync ever sends it, so refuse instead.
  if(!persistence.get('online')) { return persistence.offline_reject(); }
  var blank = {};
  Object.keys(instruction).forEach(function(key) { blank[key] = null; });
  record.setProperties(instruction);
  var saving = record.save();
  // Already on its way, so clear it now: a second save before the answer must not carry it, nor one after a refusal.
  record.setProperties(blank);
  return saving.then(function(res) {
    // Ember Data keeps what was accepted as the saved copy, which rollbackAttributes goes back to.
    record.store.push({data: {id: record.get('id'), type: record.constructor.modelName, attributes: blank}});
    return res;
  });
}
