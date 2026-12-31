import persistence from './persistence';

/* Saves a record with values that are an instruction to the server (add this person, remove that one), then forgets them,
   saved or refused. A save sends every attribute, so anything left on the record would go out again with the next save.
   The push clears the saved copy too, which rollbackAttributes goes back to. */
export default function save_once(record, instruction) {
  // Offline, a save of a room or an organization resolves as done but no sync ever sends it, so refuse instead.
  if(!persistence.get('online')) { return persistence.offline_reject(); }
  var blank = {};
  Object.keys(instruction).forEach(function(key) { blank[key] = null; });
  var forget = function() {
    record.setProperties(blank);
    record.store.push({data: {id: record.get('id'), type: record.constructor.modelName, attributes: blank}});
  };
  record.setProperties(instruction);
  return record.save().then(function(res) {
    forget();
    return res;
  }, function(err) {
    forget();
    throw err;
  });
}
