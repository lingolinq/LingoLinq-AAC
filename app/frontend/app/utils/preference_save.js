import RSVP from 'rsvp';
import { same_person } from './backend_user_id';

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
  if (row && row.persisted && object && object.id === 'self' && object.supervisor_key) {
    options.queued_supervisor_at = row.persisted;
  }
  return Object.keys(options).length ? { adapterOptions: options } : undefined;
}

// Sync writes 'self' but the server answers with the real account ID. Caching that reply
// leaves the 'self' row marked for another replay. Only a successful online write can
// acknowledge it. Never clear a newer edit or a different account on the same device.
export function store_updated_record(persistence, modelName, snapshot, response) {
  var stored = persistence.store(modelName, response);
  var options = snapshot.adapterOptions;
  if (modelName !== 'user' || !options || !options.queued_supervisor_at) { return stored; }
  return stored.then(function() {
    return waiting_user('self');
  }).then(function(row) {
    var prior = row.existing && (row.existing.user || row.existing);
    if (!prior || !prior.changed || row.persisted !== options.queued_supervisor_at ||
        prior.supervisor_key !== options.supervisor_key || !same_person(prior, response.user || response)) { return; }
    var clean = Object.assign({}, prior);
    delete clean.changed;
    delete clean.supervisor_key;
    delete clean.supervisor_command_queued;
    delete clean.preference_keys;
    return persistence.store('user', { user: clean });
  });
}

// Before an offline save of a user stores its local copy: set the copy's list per
// queued_preference_keys. The copy already waiting is read by its storage id (storage.find_all, the
// id index), NOT through persistence.find or storage.find: for the session user that id is 'self';
// persistence.find redirects 'self' to the real id (settings/selfUserId), and dbman.find looks a
// non-numeric user key up by user name, so both read a different row (adversary review, 2026-10-22).
// A lookup that fails keeps the replay whole, as before this change.
function waiting_user(id) {
  var storage = window.lingoLinqExtras && window.lingoLinqExtras.storage;
  return (storage && id) ? RSVP.resolve(storage.find_all('user', [id])).then(function(list) {
    var item = (list || [])[0];
    var row = item ? (item.data || item) : null;
    return { existing: row ? (row.raw || row) : null, persisted: row && row.persisted };
  }, function() {
    return { failed: true };
  }) : RSVP.resolve({ failed: true });
}

export function keep_queued_keys(modelName, record) {
  var raw = record && record[modelName];
  if (modelName !== 'user' || !raw) { return RSVP.resolve(); }
  var listed = Array.isArray(raw.preference_keys);
  if (!listed && raw.supervisor_key) { return RSVP.resolve(); }
  return waiting_user(raw.id).then(function(res) {
    // Both listed and whole saves replace the offline row. Carry forward only an
    // unsent command for this account. Older clients also stored spent commands,
    // and two users of the same device can each have a row keyed 'self'.
    var previous = res.existing && (res.existing.user || res.existing);
    if (!raw.supervisor_key && previous && previous.changed && previous.supervisor_command_queued &&
        previous.supervisor_key && same_person(raw, previous)) {
      raw.supervisor_key = previous.supervisor_key;
      raw.supervisor_command_queued = true;
    }
    if (!listed) { return; }
    var keys = res.failed ? null : queued_preference_keys(res.existing, raw.preference_keys);
    if (keys) { raw.preference_keys = keys; } else { delete raw.preference_keys; }
  });
}
