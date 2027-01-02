## 2026-12-21: a user read pushed into the store misses the session record, and a 0 timeout is not "no wait"

- **Do not push a hand-made user GET into the store to refresh a record; read the answer.** The session user is
  keyed `'self'`, and `serializers/application.js` `normalizeResponse` pins the id to `'self'` only for
  `findRecord` and `updateRecord`. `store.push(store.normalize('user', data.user))` carries the real id, so it writes
  a second record and the session record keeps its old values. In the home-board retry this turned every failed
  save of a person's own home board into a reported success. Every test used a real id, so none could see it: test
  anything that touches the session user with an `id: 'self'` record that has `_actual_id`.
- **A request limit computed from a remaining budget can switch the limit off.** `utils/persistence.js#ajax` turns a
  falsy timeout into 45 s, and jQuery sets no timer for a negative one. Use a fixed limit; for one try with no
  resend, pass `attempt: 3` with it (`utils/extras.js` resends a GET while `attempt <= 2`).
- **Board id or key alone does not prove a home-board save was stored when the pick is the board already home.**
  `process_home_board` stores the locale and level as sent, so compare those too when they were sent.

See [home board save retry](../../2026-12-19_home-board-save-retry.md).
