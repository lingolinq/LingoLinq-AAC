import { computed } from '@ember/object';
import { same_person } from './backend_user_id';

// The API also requires a full sign-in. SessionUser alone can be the account
// someone is acting as, and the same person can appear as 'self' or a real ID.
export default function supervision_owner(path) {
  return computed(
    path + '.{id,global_id,_actual_id}', path + '.permissions.delete',
    'appState.sessionUser.{id,global_id,_actual_id}', 'session.as_user_id',
    function() {
      const me = this.get('appState.sessionUser');
      return !this.get('session.as_user_id') && !!this.get(path + '.permissions.delete') &&
        same_person(this.get(path), me, me);
    }
  );
}
