# Word prediction: learned words are kept per person (2026-12-29)

## Ask

The prediction rail learns from the words a person picks. Keep that learning separate for each
person who uses a device, including while a supervisor models for a communicator.

## Lessons consulted

- `app/frontend/app/utils/word_suggestions.js:1485` `scope_key_for`: the one definition of "whose
  words are these". It uses `referenced_user`, not `currentUser`, and rejects the placeholder id
  `'self'`.
- `app/frontend/CLAUDE.md`, "ESLint gate is line-anchored": five baselined rows sit in this file
  (280, 319, 487, 531, 1273), so new code goes where those rows do not move.

## Fact sheet

- (a) Where the value is read. CONFIRMED.
  - Words learned on the device are read in one place, the reranking step of `lookup`
    (`word_suggestions.js:667-673`), and written in one place, `record_selection` (`:856-892`).
    Both use one storage key for the whole device (`:17-18`).
  - `record_selection` has two callers, `controllers/board/index.js:1718` and
    `controllers/user/board-detail.js:9067`. Neither passes a person.
  - `lookup_with_ai` also merges words the server has saved (`:1216-1235`). Nothing in the app has
    managed to save a row (see (c)); whether production holds rows from elsewhere was not checked.
  - The rail's in-memory result is already keyed by person (`:516`), so a change of person always
    recomputes and re-reads storage.
- (b) Shapes the person can be in. CONFIRMED.
  - a real id: signed in as themselves, speaking as someone, or modeling (`services/app-state.js`
    `referenced_user`);
  - `'self'` with no real id yet, a short window while the session record loads
    (`models/user.js`, comment above `_actual_id`);
  - nobody signed in. Learning works on the device today and existing tests rely on it
    (`tests/utils/word_suggestions-test.js:176-201`).
- (c) Claims checked.
  - "Picks are also saved to the account." FALSE. `flush_sync_queue` (`:1279-1294`) sends JSON
    without a content type, so jQuery labels it as a form. Checked with the repo's jQuery in Chromium
    (header `application/x-www-form-urlencoded; charset=UTF-8`) and with a request to the real Rails
    route: that body gets `200`, `count: 0` and saves no rows to the database (the picks are still sent); the same body sent as
    `application/json` saves both rows. The client then empties its queue. Same code on `main`.
  - The five baselined lint rows are above. CONFIRMED (`.eslint-todo:1039-1043`).

## Red tests

`tests/unit/utils/word-suggestions-learned-words-owner-test.js`. Before the change every test
fails on its own assertion.

## Proposal

- **A (chosen): one list per person on the device, and no upload.** The two storage keys get the
  person's id as a suffix, from `scope_key_for`. Nobody signed in keeps its own list. A person whose
  id is not known yet reads and writes nothing. `record_selection` stops queueing the upload.
  The old device-wide lists and any queued upload are removed at first use: nothing says whose words
  they hold.
- **B: also save to the person's account.** Needs an owner on every entry, a server-side permission
  check, and respect for the person's logging setting. It would store word choices the server has never
  stored. Not chosen; it can be added later.
- **Simplest alternative: clear the lists at sign-out.** Rejected: it does not cover modeling, and
  each person would lose their learning every time.
- **Risks:** learning on every device starts again once, because the old lists are removed.
- **Left in place, now unused:** `queue_sync`, `schedule_sync_flush`, `flush_sync_queue` and
  `POST /prediction_entries/sync`. Removing them means removing their tests, which needs approval.
  `GET /prediction_entries` still runs and finds nothing.
- **Mutations that must turn the tests red:** drop the person from the key; key on the session user
  instead of the communicator; let `'self'` through; restore the upload call.

## Proposal review (2026-12-29)

One adversary pass on this proposal, before any app code changed: go with changes, nothing Critical
or High. Each point was checked in the code. Applied: a test that a pick is not queued for upload, a
test of the clean-up through a normal look at the rail, edits that do not move the baselined lint
rows, and the fact-sheet corrections above.

Change after the review, not reviewed again: the old lists are removed when the rail is first used,
not at start-up, so the test covers the real path.

## Result

- `word_suggestions.js`: `learned_words_key`, `read_learned_words`, `write_learned_words`.
- Tests with "prediction", "suggestion" or "word_suggestions" in the name: 173 pass, 0 fail, 4 todo.
- Full frontend suite in CI's two parts, timing-strict: 6,545 tests, 0 fail (6,503 pass, 37 skipped,
  5 todo; both skips and todos are in tests this change does not touch).
- Falsified in the built bundle, new tests only: no person in the key (3 fail), signed-in person
  instead of the communicator (2 fail), `'self'` let through (1 fails), upload restored (2 fail),
  old lists not removed (1 fails).
- `npm run lint:js:ci`: no new findings.
- Not checked: a click-through in the running app.

## Follow-ups (not in this change)

- Remove the unused upload code and the `prediction_entries` endpoints with their tests, or finish them
  with an owner on each entry, a permission check and the logging preference.
- Prediction telemetry (`log_prediction_telemetry`) is also sent without a content type, so by reading
  it saves no rows either. Not tested.
- Reloading while modeling: until the communicator's record loads, `referenced_user` is the supervisor,
  so a pick in that moment joins the supervisor's list. If the record fails to load
  (`services/app-state.js:566-574`), that lasts for the session. By reading only, not reproduced.
- Nothing removes a person's list after they stop using a device.

## Pull request review (2026-12-30)

- Red-team pass and the Codex connector: nothing to fix.
- Traci's review: nothing blocks the code. Applied: "no rows saved to the database" instead of broader
  wording, the longer reload gap above, and the queue check now runs before the rail is read, so a
  restored upload fails it.
