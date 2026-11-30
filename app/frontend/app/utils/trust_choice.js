import RSVP from 'rsvp';
import { cached_self_is } from './session_account';

/* THE PERSON'S OWN TRUST ANSWER (pass 2 of the final review of #1268, Traci 2026-11-11).
 *
 * Sets the device's trust (`preferences.device.long_token`) together with the time of the explicit choice. The
 * server records an owner's choice only when that stamp is fresh and the save is the person's own, on their own
 * device (app/models/user.rb process_device): newer than the last answer that device recorded, so a tablet with a
 * wrong clock still counts (and within 10 minutes of server time after a fast clock was corrected). Only then does a trusted browser device drop the
 * organization's idle timeout (app/models/device.rb clean_old_keys). Called by the "Trust this Device" question
 * (components/login-form.js, through save_device_trust below) and by Preferences when the person changes "Keep me
 * logged in on this private device" (controllers/user/preferences.js). A supervisor's or an operator's save leaves
 * the device's trust unchanged (the server drops it; Preferences shows the control only on your own account). The
 * server strips the stamp from preferences; a retried or replayed older save carries a stamp older than the
 * device's last recorded answer and is not counted either. Limits: the first stamped answer on a device counts at
 * any age, and a clock that went slow after an answer was recorded is refused.
 */
export function trust_answer(choice, now) {
  return { long_token: !!choice, long_token_chosen_at: Math.round((now || Date.now()) / 1000) };
}

export function record_trust_choice(user, choice, now) {
  var answer = trust_answer(choice, now);
  user.set('preferences.device.long_token', answer.long_token);
  user.set('preferences.device.long_token_chosen_at', answer.long_token_chosen_at);
}

/* THE "TRUST THIS DEVICE" SAVE AT SIGN-IN (#1407). It used to load the store's `self` record and save all of it.
 * After a sign-in from the "Please Log Back In" dialog that record can still be the previous session's account
 * (the user a masquerade was viewing, or whoever was signed in before), so its name, email and device settings
 * were written onto the account now signed in. Reloading it first is not enough: Ember Data merges the reply into
 * the cached record, and the server leaves some fields out (lib/json_api/user.rb).
 *
 * So this reads the signed-in account with a plain request (no store, no cached record), takes this device's
 * settings from it, and sends back only those with the answer, listed as the one preference it changes
 * (`preference_keys`, app/models/user.rb listed_preference_keys). Sending the device's settings, not just the
 * answer, keeps what the old save did for a new device: the server's device block for it is inherited from the
 * nearest device until saved under its own key (lib/json_api/user.rb, app/models/user.rb process_device), and a
 * device left with only the answer would fall back to default voice and access settings. JSON, so `false` and the
 * key list arrive as they are. Afterwards the cached `self` record takes the answer only when it is the account
 * signed in (utils/offline_shell.js follows `preferences.device.long_token` there).
 *
 * Nothing is sent unless the read is the account signed in on this tab (`user_id`; when that is unknown the read is
 * taken as it is, as before) and carries a device block: a read answered for someone else (a leftover masquerade
 * still sends X-As-User-Id, utils/extras.js) would put this answer on their account, and a reply without a device
 * block would send the answer alone and drop the device's settings.
 *
 * Rejects with `{step: 'retrieve'}` when the read fails or is not usable, and `{step: 'update'}` when the save
 * fails. Updating the cached record afterwards is best-effort: the answer is already saved. */
export function save_device_trust(persistence, store, user_id, choice, now) {
  return persistence.ajax('/api/v1/users/self', { type: 'GET' }).then(function(res) {
    var account = res && res.user;
    var current = account && account.preferences && account.preferences.device;
    if(!account || (user_id && account.id !== user_id) || !current || typeof current !== 'object') {
      return RSVP.reject({ step: 'retrieve', error: 'not the signed-in account, or no device settings' });
    }
    var device = Object.assign({}, current, trust_answer(choice, now), { asserted: true });
    return persistence.ajax('/api/v1/users/self', {
      type: 'PUT',
      contentType: 'application/json',
      dataType: 'json',
      data: JSON.stringify({ user: { preferences: { device: device }, preference_keys: ['device'] } })
    }).then(function(saved) {
      try {
        if(cached_self_is(store, user_id)) {
          var cached = store.peekRecord('user', 'self');
          cached.set('preferences.device.long_token', device.long_token);
          cached.set('preferences.device.asserted', true);
        }
      } catch(e) { /* best-effort; the answer is saved */ }
      return saved;
    }, function(err) {
      return RSVP.reject({ step: 'update', error: err });
    });
  }, function(err) {
    return RSVP.reject({ step: 'retrieve', error: err });
  });
}

export default record_trust_choice;
