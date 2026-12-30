import i18n from './i18n';

// Re-exported so sign-in pages read all their error checks from one place.
export { default as isRateLimited } from './rate_limited';

// #1640: after 4 wrong passwords from one network address the server locks sign-in to that account from that
// address (lib/password_attempts.rb). /token and the Google link answer {error: 'account_locked'}; /token adds
// attempts_left: 1 to its wrong-password answer on the last try before the lock (session_controller.rb#token).
export function lockedMessage() {
  return i18n.t('sign_in_locked', "Too many wrong passwords. Sign-in for this account is locked on this network. Reset the password, or ask someone who supervises this account to unlock it.");
}

export function wrongPasswordMessage(err) {
  if(err && err.attempts_left === 1) {
    return i18n.t('invalid_login_last_try', "Invalid user name or password. One more wrong password will lock this account on this network.");
  }
  return i18n.t('invalid_login', "Invalid user name or password");
}
