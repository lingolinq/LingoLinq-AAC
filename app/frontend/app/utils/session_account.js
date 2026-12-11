/* WHOSE ACCOUNT IS THE STORE'S CACHED `self` RECORD? (#1407)
 *
 * The session account is loaded as `findRecord('user', 'self')` and keeps the literal id 'self'; its real id is
 * `_actual_id` (serializers/application.js), read through `global_id` (models/user.js). After a sign-in without a
 * page reload, from the "Please Log Back In" dialog, the cached record can still be the previous session's
 * account (the user a masquerade was viewing, or whoever was signed in before), and code that reuses or saves it
 * then acts on the wrong account.
 *
 * True when the cached record is `user_id`'s account. A record whose account cannot be told (no real id) counts as
 * not theirs. With `{or_none: true}`, nothing cached counts as theirs too (nothing stale to reuse). */
export function cached_self_is(store, user_id, opts) {
  var cached = store && typeof store.peekRecord === 'function' ? store.peekRecord('user', 'self') : null;
  if(!cached) { return !!(opts && opts.or_none); }
  var id = cached.get('global_id') || cached.get('_actual_id');
  return !!user_id && !!id && id !== 'self' && id === user_id;
}

/* The person signed in on this tab. The session's own `user_id` first (set by session.restore, login_success and
 * check_token), then the saved login (`auth_settings`), which every tab shares. While masquerading
 * (`session.as_user_id`), the session's `user_id` is the account being viewed (services/session.js check_token takes
 * it from token_check, which answers for that account), so only the saved login answers: it keeps the person who
 * signed in (components/masquerade.js changes only as_user_id and user_name). Null when nothing knows. */
export function signed_in_user_id(session, stashes) {
  var has_session = session && typeof session.get === 'function';
  var own = has_session && !session.get('as_user_id') ? session.get('user_id') : null;
  if(own) { return own; }
  var auth = stashes && typeof stashes.get_object === 'function' ? stashes.get_object('auth_settings', true) : null;
  return (auth && auth.user_id) || null;
}

export default cached_self_is;
