## 2026-12-29: a reload during a save replaces a raw attr that was changed in place

- **A `reload()` that answers while a save is in flight overwrites an `attr('raw')` changed by a nested `set`.** A
  nested set such as `user.set('preferences.home_board', x)` changes the object in place, so Ember Data never records
  `preferences` as a local or in-flight change, and the reload's answer replaces it. If the save then fails there is
  no commit to put it back. Code that resolves a save as successful after reading the server must also put the stored
  value back in memory, or the next save sends the reloaded old value. `user.preferences` is `attr('raw')` at
  `app/frontend/app/models/user.js:171`.
- **Before guarding "a newer change was made", count the writers.** Eight places write the home board into memory
  directly and only one goes through the guarded save function, so a guard inside it cannot see most newer picks.
