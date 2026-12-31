import RSVP from 'rsvp';
import { same_person } from './backend_user_id';
import i18n from './i18n';
import modal from './modal';

/* A SUPERVISION CHANGE MADE OFFLINE (#1704): leaving a school, removing or adding a supporter. It waits
   inside the account's row in the device database until a sync sends it. The row carries:
   - `supervisor_key`: the first waiting command, `supervisor_command_queued`: it has not been sent
     (older clients also left spent commands on the row);
   - `supervisor_keys_after`: commands made after it, in order;
   - `supervisor_command_by`: the account that was signed in when it was made. Only that account sends it.
   A row is sent by replay_supervisor_commands, one save per command, and each answer takes its command off
   the row (settle_command), so a command is sent once. */

function signed_in_id() {
  var stashes = window.persistence && window.persistence.stashes;
  var settings = stashes && stashes.get_object && stashes.get_object('auth_settings', true);
  return (settings && settings.user_id) || null;
}

// One read-then-write of an account's row at a time. A sync refreshes the account in the background while it
// sends the waiting change: a refresh that read the change before the answer took it off, and wrote after,
// put it back and it was sent again. Do not call it from inside itself.
var last_turn = RSVP.resolve();
export function in_turn(work) {
  var mine = last_turn.then(work);
  last_turn = mine.then(null, function() { });
  return mine;
}

function storage() { return window.lingoLinqExtras && window.lingoLinqExtras.storage; }

function commands_of(row) {
  return row.supervisor_key ? [row.supervisor_key].concat(row.supervisor_keys_after || []) : [];
}

function put_commands(row, commands, made_by) {
  delete row.supervisor_keys_after;
  delete row.supervisor_command_by;
  if (!commands.length) {
    delete row.supervisor_key;
    delete row.supervisor_command_queued;
    return;
  }
  row.supervisor_key = commands[0];
  row.supervisor_command_queued = true;
  if (commands.length > 1) { row.supervisor_keys_after = commands.slice(1); }
  if (made_by) { row.supervisor_command_by = made_by; }
}

// Whether the choice `newer` takes the place of `older`, which is still waiting: another answer to the same
// school's staff invitation, the same person added again, or a person removed whose adding was waiting. An add
// never replaces a waiting removal: the server's add does not take editing away, so dropping the removal could
// leave more access than was asked for. `row.supervisors` turns the name an add uses into the id a removal uses.
function replaces(newer, older, row) {
  var school = /^(?:approve|remove)_supervision-(.+)$/;
  var add = /^add(?:_[a-z_]+)?-(.+)$/;
  var target = function(pattern, command) { return ((pattern.exec(command) || [])[1] || '').toLowerCase(); };
  if (target(school, newer)) { return target(school, newer) === target(school, older); }
  var added = target(add, older);
  if (!added) { return false; }
  if (target(add, newer)) { return target(add, newer) === added; }
  return ((row && row.supervisors) || []).some(function(person) {
    return newer === 'remove_supervisor-' + person.id && (person.user_name || '').toLowerCase() === added;
  });
}

function is_queued(row) { return !!(row && row.changed && row.supervisor_command_queued && row.supervisor_key); }

// The row of a user by its storage id (storage.find_all, the id index), NOT through persistence.find or
// storage.find: for the session user that id is 'self'; persistence.find redirects 'self' to the real id
// (settings/selfUserId), and dbman.find looks a non-numeric user key up by user name, so both read a
// different row (adversary review, 2026-10-22).
export function waiting_user(id) {
  return (storage() && id) ? RSVP.resolve(storage().find_all('user', [id])).then(function(list) {
    var item = (list || [])[0];
    var row = item ? (item.data || item) : null;
    var raw = row ? (row.raw || row) : null;
    return { existing: raw ? (raw.user || raw) : null, persisted: row && row.persisted };
  }, function() {
    return { failed: true };
  }) : RSVP.resolve({ failed: true });
}

// An offline save (`raw`) is about to replace the row `previous`: keep the commands already waiting for
// this account, then this save's own.
export function queue_command(raw, previous) {
  var made_now = raw.supervisor_key;
  var me = signed_in_id();
  if (is_queued(previous) && same_person(raw, previous)) {
    var commands = commands_of(previous);
    if (made_now) { commands = commands.filter(function(older) { return !replaces(made_now, older, previous); }); }
    if (made_now && commands[commands.length - 1] !== made_now) { commands.push(made_now); }
    put_commands(raw, commands, previous.supervisor_command_by || (made_now && me));
  } else if (made_now) {
    put_commands(raw, [made_now], me);
  }
}

// persistence.store, both copies, for an account. An offline save (`changed`) already took its turn in
// updateRecord. Anything else is the server's copy replacing the row, and keeps a command still waiting.
export function store_user_row(record, write) {
  if (record.raw.changed) { return write(record); }
  return in_turn(function() { return keep_waiting_command(record).then(write); });
}

// The record to write: with a command waiting, the server's copy still carrying it. The rest of the old row is
// not kept, except preferences it lists, so the replay does not write old values over newer ones (#1141).
function keep_waiting_command(record) {
  return waiting_user(record.id).then(function(res) {
    var previous = res.existing;
    if (!is_queued(previous) || !same_person(record.raw, previous)) { return record; }
    var raw = Object.assign({}, record.raw, { changed: true, preference_keys: [] });
    put_commands(raw, commands_of(previous), previous.supervisor_command_by);
    if ((previous.preference_keys || []).length) {
      raw.preference_keys = previous.preference_keys.slice();
      raw.preferences = with_listed(raw.preferences, previous.preferences, raw.preference_keys);
    }
    return Object.assign({}, record, { raw: raw, changed: true });
  });
}

function with_listed(fresh, waiting, keys) {
  var out = Object.assign({}, fresh);
  var from = waiting || {};
  keys.forEach(function(key) {
    var progress = /^progress\.(.+)$/.exec(key);
    if (progress) {
      out.progress = Object.assign({}, out.progress);
      out.progress[progress[1]] = (from.progress || {})[progress[1]];
    } else {
      out[key] = from[key];
    }
  });
  return out;
}

// The server answered `command`: take it off the row. `delivered_at` is the `persisted` stamp of the row a
// successful save sent; if the row is still that one, its other edits were sent too. A refusal passes none.
// `newest`: the person made this choice just now and the server took it, so waiting ones it replaces go too.
export function settle_command(id, person, command, delivered_at, newest) {
  return in_turn(function() { return take_command_off(id, person, command, delivered_at, newest); });
}

function take_command_off(id, person, command, delivered_at, newest) {
  return waiting_user(id).then(function(res) {
    var row = res.existing;
    var commands = row ? commands_of(row) : [];
    var waiting = commands.length;
    var at = commands.indexOf(command);
    if (at !== -1) { commands.splice(at, 1); }
    if (newest) { commands = commands.filter(function(older) { return !replaces(command, older, row); }); }
    var delivered = !!delivered_at && res.persisted === delivered_at;
    if (!row || !row.changed || !same_person(row, person)) { return; }
    if (commands.length === waiting && (waiting || !delivered)) { return; } // nothing taken off, nothing sent
    var nothing_else = Array.isArray(row.preference_keys) && row.preference_keys.length === 0;
    var raw = Object.assign({}, row);
    put_commands(raw, commands, row.supervisor_command_by);
    if (commands.length) {
      if (delivered) { raw.preference_keys = []; }
    } else if (delivered || nothing_else) {
      delete raw.changed;
      delete raw.preference_keys;
    }
    return storage().store('user', { id: raw.id, key: raw.key, raw: raw, changed: !!raw.changed });
  });
}

// The account just accepted this school's invitation: leaving it, asked for while offline, must not be sent
// after. The row can be keyed 'self', so both are looked at. A failed read does not undo the approval.
export function approved_school(person_id, school_id) {
  return RSVP.all([person_id, 'self'].map(function(id) {
    return settle_command(id, { id: person_id }, 'remove_supervisor-org-' + school_id);
  })).then(null, function() { });
}

// Rows from before `supervisor_command_by` was recorded: only the account itself sends them.
function may_send(row) {
  var me = signed_in_id();
  if (row.supervisor_command_by) { return row.supervisor_command_by === me; }
  return !me || same_person(row, { id: me });
}

// The server read the change and said no. A lost connection, a server error or an ended session (which the
// server also answers with 400, plus `invalid_token`) is not an answer to the change: it stays waiting.
export function was_refused(err) {
  var body = (err && err.errors && err.errors[0]) || {};
  var xhr = (err && err.fakeXHR) || {};
  var json = xhr.responseJSON || {};
  // the installed app gets every answer as a 200, with the real status inside (ApplicationController#api_error)
  var inside = (err && err.result) || {};
  if (body.invalid_token || json.invalid_token || inside.invalid_token || (err && err.invalid_token)) { return false; }
  return [400, 403, 404, 422].indexOf(parseInt(inside.status || body.status || xhr.status, 10)) !== -1;
}

export function has_command(raw) { return !!(raw && (raw.user || raw).supervisor_key); }

// sync_changed, for a user row with a command. `find_record` loads the account. Each step reads the row
// again: loading the account may have replaced it, and an earlier step took its command off.
export function replay_supervisor_commands(raw, find_record, save_options) {
  var object = raw.user || raw;
  if (!may_send(object)) { return RSVP.resolve(); }
  var steps_left = commands_of(object).length;
  var any_refused = false;
  return find_record(object.id).then(function(record) {
    var step = function() {
      if (steps_left-- <= 0) { return RSVP.resolve(); }
      return waiting_user(object.id).then(function(res) {
        var row = res.existing;
        if (!row || !row.changed || !row.supervisor_key || !may_send(row)) { return; }
        var command = row.supervisor_key;
        var reply = {};
        var options = save_options(row, res);
        options.adapterOptions.supervisor_reply = reply;
        record.setProperties(row);
        return record.save(options).then(function() {
          any_refused = any_refused || !!reply.refused;
        }, function(err) {
          if (!was_refused(err)) { return RSVP.reject({ error: 'failed to save offline record, user ' + object.id }); }
          any_refused = true;
          return settle_command(object.id, row, command);
        }).then(step);
      });
    };
    return step();
  }).finally(function() {
    if (any_refused) {
      modal.error(i18n.t('offline_supervision_change_refused', "A change to your supporters or schools that you made while offline did not go through. Please check your settings and try again."), false, false, { timeout: 10000 });
    }
  });
}
