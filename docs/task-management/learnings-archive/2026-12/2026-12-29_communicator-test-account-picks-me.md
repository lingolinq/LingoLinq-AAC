**A "communicator" test account makes the user picker choose "me" by itself; real org managers are supporters.**
The user API sends `supervisees` only when there are some, or `[]` for a supporter; a communicator with none gets no
key, and the picker's `didInsertElement` (`app/frontend/app/components/user-select.js`) then calls `action('self')`,
which closes Switch Communicators.
`Organization#add_manager` sets role "supporter", so real managers never hit this: don't read the self-close in a dev
check as a bug. To test with a stand-in manager org, set `supervisees: []` in the browser, or save the account as a
supporter and restore it after.
