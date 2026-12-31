import ApplicationSerializer from './application';
import { listed_preferences } from '../utils/preference_save';

/**
 * COPPA + EU registration: send coppa_under_13 / parent_consent_email (under-13
 * account activation only), plus country and under_16 (EU AI prefer-gate flags).
 *
 * We merge from snapshot.attributes() after super.serialize() so values match the
 * live record (register route sets them immediately before save). Patching only
 * serializeIntoHash proved unreliable across Ember Data versions/paths.
 */
/*
 * `_actual_id` is deliberately NOT listed in `attrs` below as `serialize: false`,
 * even though it is a response-only field and looks exactly like the five that
 * ARE listed. Traced before deciding, because the obvious cleanup is wrong:
 *
 *   - `serialize: false` takes effect in `serialize()`, which is reached by
 *     `serializeIntoHash` -> `persistence#convert_model_to_json`
 *     (services/persistence.js:3691 — the LIVE copy; utils/persistence.js:3713
 *     mirrors it and differs only in the receiver of `temporary_id()`).
 *   - That function is used by the OFFLINE branches of createRecord /
 *     updateRecord / deleteRecord (services/persistence.js:4701, 4740, 4765) to
 *     write the record into local storage. It is the only writer of the local
 *     copy when a save happens offline.
 *   - The session user is keyed 'self' (serializers/application.js), so a local
 *     copy WITHOUT `_actual_id` has no usable backend id at all — exactly the
 *     state that locked the eval's own author out of their workbook, and what
 *     `models/user.js#global_id` exists to resolve.
 *
 * So dropping it from serialization would reintroduce that bug for anyone who
 * saves while offline. Sending it to the server is harmless by comparison:
 * `User#process_params` is a whitelist with no mass-assignment, so the server
 * reads the key nowhere and discards it. (The ONLINE fetch path stores the raw
 * network response via store_eventually, not serializer output, which is why
 * this only bites the offline-save case.)
 *
 * Verified rather than assumed — see PR #807, where this was deferred as
 * untraced, and the follow-up branch that traced it.
 */
export default ApplicationSerializer.extend({
  // Server sets these on responses; never send on create/update (was defaulting to false and looked like a COPPA bug).
  attrs: {
    /* `supervisees` MUST NOT BE SERIALIZED, and this is a silent data-loss fix, not a tidy-up
     * (2026-09-24).
     *
     * SYMPTOM: a supporter's view preference would not stick. Switching Basic <-> Modern flipped
     * the shell, then any page that refreshed the user record put it back -- reported twice, as
     * "clicked the logo and it converted me" and "click an organization and it switches me".
     *
     * CAUSE, traced in the browser: `user.save()` REJECTED before issuing any request, with
     * "Converting circular structure to JSON ... starting at object with constructor 'Store'".
     * `supervisees` is `attr('raw')` (models/user.js:183) and its entries carry a materialised
     * `current_badge`, whose `_secretInit.store` points back at the Ember Data Store --
     * measured at `supervisees.0.current_badge._secretInit.store`. Serializing the record walks
     * that and throws. `set_view_style` ends in `.then(null, function() { })`, so the rejection
     * was swallowed and the preference silently never persisted. `changedAttributes()` confirms
     * the dirty attribute is `supervisees`, not `preferences` -- every preference save on a
     * supporter's record was riding on a payload that could not be built.
     *
     * WHY DROPPING IT IS SAFE: `supervisees` is server-computed and read-only, and
     * `User#process_params` is a whitelist with no mass-assignment, so the server already
     * discards this key. Not sending it cannot lose data; it only stops the serializer choking.
     * Same reasoning the note above this block applies to `_actual_id`, with the opposite
     * conclusion because that one IS read back by the offline path and this one is not.
     * CORRECTED 2026-10-01: the offline path DOES read it back. persistence#convert_model_to_json
     * stores the serialized user as the whole local record, so an offline save erased the list.
     * It stays off the network payload (minimisation; the server ignores it) and `serialize`
     * below adds a plain copy only for that local copy (`options.localCopy`). */
    supervisees: { serialize: false },
    seat_invitations: { serialize: false },
    coppa_parental_consent_pending: { serialize: false },
    school_handoff_ai_blocked: { serialize: false },
    eu_under_16: { serialize: false },
    eu_ai_parental_consent_pending: { serialize: false },
    eu_ai_parental_consent_active: { serialize: false },
    eu_ai_parental_consent_parent_email: { serialize: false },
    // Which protected symbol libraries the user may use (lib/json_api/user.rb, utils/symbol-access.js).
    enabled_protected_sources: { serialize: false },
  },
  serialize(snapshot, options) {
    var json = this._super(snapshot, options);
    if (!json || typeof json !== 'object' || !snapshot) {
      return json;
    }
    // The supervisee list, for the OFFLINE local copy only (see `supervisees` in attrs above).
    if (options && options.localCopy && snapshot.record && typeof snapshot.record.get === 'function') {
      var supervisees = snapshot.record.get('supervisees');
      if (Array.isArray(supervisees)) { json.supervisees = plain_copy(supervisees, []); }
    }
    // Include the command only on the save that requested it (including a queued save).
    if (snapshot.adapterOptions && snapshot.adapterOptions.supervisor_key) {
      json.supervisor_key = snapshot.adapterOptions.supervisor_key;
      // Only the offline copy can carry an unsent command into another edit.
      if (options && options.localCopy) { json.supervisor_command_queued = true; }
    }
    // The keys a save changed, from `save({adapterOptions: {preference_keys}})` (utils/preference_save.js).
    // Per save: adapterOptions belong to this snapshot only, so the list never reaches a later save.
    var listed = snapshot.adapterOptions && snapshot.adapterOptions.preference_keys;
    if (Array.isArray(listed)) {
      json.preference_keys = listed.slice();
      // The request carries only those preferences. The offline local copy (`localCopy`) is the record
      // itself, so it stays whole; the list it keeps is what its replay sends (utils/preference_save.js).
      if (!(options && options.localCopy)) { json.preferences = listed_preferences(json.preferences, listed); }
    }
    // Response-only flags; never POST them (new records default DS.attr('boolean') to false).
    // The offline local copy is the whole record, so it keeps them (#1063): without them a record
    // restored offline loses its consent state. A replay goes through a plain save, which drops
    // them again here.
    var keepForLocalCopy = !!(options && options.localCopy && snapshot.record && typeof snapshot.record.get === 'function');
    RESPONSE_ONLY_KEYS.forEach(function(key) {
      delete json[key];
      if (keepForLocalCopy) {
        var value = snapshot.record.get(key);
        if (value !== undefined && value !== null) { json[key] = value; }
      }
    });
    // Prefer live record values so createRecord().save() always sends fields the server expects.
    var record = snapshot.record;
    if (record && typeof record.get === 'function') {
      var u13 = record.get('coppa_under_13');
      if (u13 === true) {
        json.coppa_under_13 = true;
      } else if (u13 === false) {
        json.coppa_under_13 = false;
      }
      var pe = record.get('parent_consent_email');
      if (pe != null && pe !== '') {
        json.parent_consent_email = pe;
      }
      var country = record.get('country');
      if (country != null && country !== '') {
        json.country = country;
      }
      var u16 = record.get('under_16');
      if (u16 === true) {
        json.under_16 = true;
      } else if (u16 === false) {
        json.under_16 = false;
      }
      var bm = record.get('birth_month');
      var by = record.get('birth_year');
      if (bm != null && bm !== '') { json.birth_month = bm; }
      if (by != null && by !== '') { json.birth_year = by; }
    }
    return json;
  },
});

// State the server sends and never accepts back (lib/json_api/user.rb), also marked `serialize: false` in attrs
// above: the consent flags, and the protected symbol libraries the user may use, which the offline copy must keep
// or a LessonPix-only user restored offline loses LessonPix again.
var RESPONSE_ONLY_KEYS = [
  'coppa_parental_consent_pending',
  'school_handoff_ai_blocked',
  'eu_under_16',
  'eu_ai_parental_consent_pending',
  'eu_ai_parental_consent_active',
  'eu_ai_parental_consent_parent_email',
  'enabled_protected_sources'
];

/* A plain-data copy for storage: primitives, arrays and plain objects are kept; anything else
   (Ember objects and records, which can reach the Store and form cycles; functions) is left out,
   as is a repeated reference along the current path. Dates become ISO strings, as JSON would. */
function plain_copy(value, path) {
  if (value === null || typeof value !== 'object') {
    return typeof value === 'function' ? undefined : value;
  }
  if (value instanceof Date) { return value.toISOString(); }
  if (path.indexOf(value) !== -1) { return undefined; }
  var next = path.concat([value]);
  if (Array.isArray(value)) {
    return value.map(function(v) { return plain_copy(v, next); }).filter(function(v) { return v !== undefined; });
  }
  var proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) { return undefined; }
  var out = {};
  Object.keys(value).forEach(function(k) {
    var v = plain_copy(value[k], next);
    if (v !== undefined) { out[k] = v; }
  });
  return out;
}
