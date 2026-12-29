**A "communicator" test account makes the user picker choose "me" by itself; real org managers are supporters.**
`lib/json_api/user.rb` sends `supervisees` only when there are some, or `[]` for a supporter; a communicator with none
gets no key, and `user-select.js` `didInsertElement` then calls `action('self')`, which closes Switch Communicators.
`Organization#add_manager` sets role "supporter", so real managers never hit this: don't read the self-close in a dev
check as a bug. To test with a stand-in manager org, set `supervisees: []` in the browser, or save the account as a
supporter and restore it after.
