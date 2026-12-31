import RSVP from 'rsvp';
import { queue_command, settle_command, waiting_user } from './queued_supervisor_command';

/* SAVE ONE SMALL PREFERENCE CHANGE WITHOUT WRITING BACK THE REST (Scot's review of #1141, 2026-10-15;
   issue #1134). `user.save()` sends the whole record, so a device holding an old copy of the account
   writes its stale values back over every preference: AI consent a parent or SLP has since turned off,
   or a tour finished on another device. This saves the record as usual and also names the keys this
   save changed; serializers/user.js sends them as `preference_keys`, and the server applies only those
   (app/models/user.rb, User.listed_preference_keys). A key is a top-level preference name, or
   'progress.<attr>' for one progress entry. The list rides on this save's adapterOptions, so it never
   carries over to a later save of the same record. */
/* The part of `preferences` a listed save sends: each listed top-level key, and for 'progress.<attr>'
   that one progress entry. The server applies the same cut (User.reduce_to_listed_preferences), so
   this keeps the request to what changed without being the only guard. */
export function listed_preferences(preferences, keys) {
  var prefs = preferences || {};
  var out = {};
  (keys || []).forEach(function(key) {
    var progress = /^progress\.(.+)$/.exec(key);
    if (progress) {
      if (prefs.progress && Object.prototype.hasOwnProperty.call(prefs.progress, progress[1])) {
        out.progress = out.progress || {};
        out.progress[progress[1]] = prefs.progress[progress[1]];
      }
    } else if (Object.prototype.hasOwnProperty.call(prefs, key)) {
      out[key] = prefs[key];
    }
  });
  return out;
}

export function save_listed_preferences(user, keys) {
  return user.save({ adapterOptions: { preference_keys: (keys || []).slice() } });
}

/* OFFLINE (review of this change, 2026-10-22). Offline, a save is stored as the record's local copy
   (services/persistence.js#updateRecord, through serializers/user.js, so the copy carries
   `preference_keys`) and replayed by sync_changed with a plain `record.save()`, which would send every
   key after all. And a later offline save of the same user overwrites that copy. So:
   - `queued_preference_keys(existing, keys)` is the list the new local copy keeps. `existing` is the copy
     already waiting (or null). Nothing waiting: this save's keys. A WHOLE save waiting: none (null), so
     the replay stays whole and that save's changes are not cut down. A listed save waiting: both lists.
   - `replay_save_options(object)` is what sync_changed passes to `record.save()` for a stored copy. */
export function queued_preference_keys(existing, keys) {
  var prior = existing && (existing.user || existing);
  if (!prior || !prior.changed) { return (keys || []).slice(); }
  if (!Array.isArray(prior.preference_keys)) { return null; }
  var all = prior.preference_keys.slice();
  (keys || []).forEach(function(k) { if (all.indexOf(k) === -1) { all.push(k); } });
  return all;
}

export function replay_save_options(object, row) {
  var keys = object && object.preference_keys;
  var options = {};
  if (Array.isArray(keys)) { options.preference_keys = keys.slice(); }
  // the stamp marks the row as sent: one with a command, and one keyed 'self', which no answer overwrites
  if (row && row.persisted && object && (object.supervisor_key || object.id === 'self')) {
    options.queued_supervisor_at = row.persisted;
  }
  return Object.keys(options).length ? { adapterOptions: options } : undefined;
}

// The server answered an online save. A command it carried is taken off the row it waited on first, then the
// answer is stored: storing keeps any command still waiting (utils/queued_supervisor_command.js). The row can be
// keyed 'self' while the server answers with the real account ID, or left there by an earlier page, so both are
// looked at. A 'self' row a sync sent without a command is marked as sent here too.
export function store_updated_record(persistence, modelName, snapshot, response) {
  var options = snapshot.adapterOptions || {};
  if (modelName !== 'user' || !(options.supervisor_key || options.queued_supervisor_at)) { return persistence.store(modelName, response); }
  var person = response.user || response;
  if (options.supervisor_reply && person.supervisor_key_refused) { options.supervisor_reply.refused = true; }
  // a choice made now, not one a sync is sending (replay_supervisor_commands passes supervisor_reply)
  var newest = !options.supervisor_reply && !person.supervisor_key_refused;
  var ids = [snapshot.id, person.id, 'self'].filter(function(id, idx, all) { return id && all.indexOf(id) === idx; });
  return RSVP.all(ids.map(function(id) {
    return settle_command(id, person, options.supervisor_key, options.queued_supervisor_at, newest);
  })).then(null, function() { }).then(function() { return persistence.store(modelName, response); });
}

// Before an offline save of a user stores its local copy: set the copy's list per
// queued_preference_keys, and keep the supervision commands already waiting (queue_command). A lookup that
// fails keeps the replay whole, as before this change.
export function keep_queued_keys(modelName, record) {
  var raw = record && record[modelName];
  if (modelName !== 'user' || !raw) { return RSVP.resolve(); }
  var listed = Array.isArray(raw.preference_keys);
  return waiting_user(raw.id).then(function(res) {
    queue_command(raw, res.existing);
    if (!listed) { return; }
    var keys = res.failed ? null : queued_preference_keys(res.existing, raw.preference_keys);
    if (keys) { raw.preference_keys = keys; } else { delete raw.preference_keys; }
  });
}
