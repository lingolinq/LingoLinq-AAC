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

export default cached_self_is;
