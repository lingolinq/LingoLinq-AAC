# 2026-12-13: Make a Copy and Set Home Board never offer premium symbols

Branch `traci/fix/copy-dialog-premium-symbols` from `origin/develop` (staging has the same code for both dialogs and
`utils/symbol-access.js`). Seen on the live staging page during the 2026-12-12 board-copy tests: opened from a board,
neither dialog offers PCS, SymbolStix or LessonPix, even to someone who has them.

## Fact sheet

(a) Where the value is read
- Make a Copy's list: `symbol_libraries` reads `current_user` (`components/copy-board.js:205-207`). CONFIRMED.
- `current_user` is set only by the `user_board` observer on `currently_selected_id` (`copy-board.js:209-280`, the set at
  235). CONFIRMED.
- The same `current_user` is the copy's recipient (`payload.user`, `copy-board.js:346`). It is also the library check for
  full copies (`library_for_copy`, 342). CONFIRMED.
- A null `payload.user` becomes `appState.currentUser`: `components/board-preview.js:298` and
  `controllers/application.js:431`. CONFIRMED.
- Set Home Board's list: `symbol_libraries` reads `selected_user` (`components/set-as-home.js:93-95`), which returns
  null when `currently_selected_id` is falsy (`set-as-home.js:79`). CONFIRMED.

(b) Every shape
- `copy-board` `currently_selected_id`:
  - `'self'` or a supervisee id, set inside `runOpening` (`copy-board.js:109,111`). `runOpening` runs from `init`
    (`copy-board.js:65`) when the opener passes a board, which every opener does: `board-preview.js:295`,
    `controllers/user/board-detail.js:7513,8435`, `controllers/application.js:416`.
  - Later from the person picker (`updateCurrentlySelectedId`, 310).
  - CONFIRMED.
- `runOpening` runs after `init` only when the board arrives later (`runOpeningWhenBoardReady`, 114-116). In that case
  the observer fires; observers are synchronous here (`LEARNINGS.md:116`). The `opening` action's `runOpening` is a
  no-op once initialized (`copy-board.js:70`). CONFIRMED.
- `set-as-home` `currently_selected_id` is set from `model.user_id` in `init` (`set-as-home.js:53`):
  - undefined from `board-actions.js:233` and `board-detail.js:8448`;
  - `setup_user_id` (a user id, or null) from `application.js:1034`;
  - `'self'` or an id from the picker.
  - CONFIRMED.
- `copy_as_home` and `set_as_home` already treat no pick as `'self'` (`set-as-home.js:166,192`). So does
  `owned_by_user` (`set-as-home.js:100-104`). CONFIRMED.

(c) Cross-file claims
- "Ember does not run observers for values set during init": CONFIRMED by the red test below. On unfixed code the
  stubbed `findRecord` is never called.
- "The older tests miss this": CONFIRMED.
  - `symbol-library-lessonpix-test.js:85` opens copy-board with `model: {}`, so `runOpening` returns early, then sets
    `currently_selected_id` after init.
  - Every set-as-home test passes a `user_id`.

## Red test

`tests/unit/components/copy-dialogs-open-for-person-test.js` opens both dialogs the way the app does. On `develop`:
6 tests, 4 failures, 2 guards passing.
- Make a Copy for yourself: nothing loaded.
- Make a Copy with a preselected supervisee: nothing loaded.
- Set Home Board, no `user_id`: `selected_user` null.
- Set Home Board as a supervisor, no `user_id`: `selected_user` null.

## Proposal

Make a Copy:
- A (recommended). Move the observer's body into a method that loads the picked person and counts its calls. The
  observer calls it. `runOpening` notes the count before it sets `currently_selected_id`, and calls the method itself
  when the count did not move, which happens during init. So the person loads exactly once however `runOpening` is
  reached. The observer stays because `symbol-library-lessonpix-test.js:90-97` sets `currently_selected_id` directly.
- B. Pass a `during_init` flag from `init` to `runOpening` and load only then. Simpler, but it ties correctness to which
  caller passes the flag.
- Rejected: replacing the observer with explicit calls. It breaks the existing test above (Rule 14). Moving
  `runOpening` to `didReceiveAttrs` changes the dialog's lifecycle, and the init comment at `copy-board.js:28-34`
  explains why handlers are bound in init.

Set Home Board:
- Treat no pick as yourself in `selected_user` (`currently_selected_id || 'self'`), as its own buttons already do.
- Do NOT preselect the preference on open in this change. A non-original preselection disables "Use the Existing Board"
  (`pending_or_copy_only`, `set-as-home.hbs:59`). That would change the default button for every person with a preferred
  library: a visible behaviour change that needs a product decision. The red test's preselect assertion for Set Home
  Board is removed from this change.

Behaviour changes this brings (to review):
1. Make a Copy's copy goes to the person the dialog shows, not `appState.currentUser`. That matters when the two differ:
   - share-board's copy for a supervisee (`share-board.js:161` passes their user name), which today copies to the
     current user;
   - a supervisor speaking as a supervisee, where the dialog shows "me" and today copies to the supervisee.
   After the fix both match the dialog, as a manual pick already does.
2. Make a Copy preselects the person's usable preferred library, as a manual pick already does (`copy-board.js:238`).
3. Loading the person also sets `home_board`, `in_board_set`, `sidebar_board` and `in_sidebar_set` (`copy-board.js:244-276`).
   Those pick the dialog's message and buttons (`copy-board.hbs:61-73,195-225`): for example "Copy as New Home Board"
   on the person's home board, or "Copy To The Sidebar" for a sidebar board. On open from a board these branches never
   ran: the dialog always fell to the `linked` or plain buttons. After the fix they run on open, as they already do after a
   manual pick. A "Checking user..." line shows while the person loads. This is the designed behaviour (the strings, and
   `copy-board-home-whole-set-test.js` for the home branch), but the dialog will look different for those boards.

Risks and questions:
- An extra user fetch on open (`findRecord`, plus `reload` when the record has no `stats`), and the sidebar board loads
  in the observer body. The manual-pick path already does this.
- The loading flag: `user_board` sets `loading` true until the person loads. Does any button wait on `loading`?
  (To check.)

Mutation that must turn the tests red: removing the explicit call in `runOpening`; restoring `if (!id) return null;`
in `selected_user`.

## Proposal review (adversary-local, before any code), and what changed

Each finding checked against the code:
- High, CONFIRMED (`copy-board.js` find_user `then`): a lookup for an earlier pick could overwrite a later pick's
  person, home-board and set flags. It was already in the code, but this fix makes it reachable on every open (a
  preselected supervisee, then a quick click on "me"). Fixed: a lookup whose pick is no longer selected is ignored, on
  success and on error.
- Medium, CONFIRMED (`copy-board.hbs:189-227`): copy buttons were live during "Checking user...", and a copy then went
  to `appState.currentUser`. Fixed: `tweakBoard` returns while `loading`. A failed lookup still copies as today.
- Medium, CONFIRMED: proposal change 1 would have flipped the recipient for a supervisor speaking as a supervisee, from
  the supervisee (today, through `currentUser`) to the supervisor. Changed: the dialog now opens with the supervisee
  being spoken as picked, when they can be edited. Their copy goes where it went before, and the dialog shows them.
- Medium, CONFIRMED: proposal change 2 (preselect on open) would have been new behaviour for people with no
  supervisees: every copy would swap symbols by default. Dropped. Both dialogs open on "Default symbols" as before.
- Low: proposal A (a call counter) was fragile. Replaced by the reviewer's design: `init` calls `load_selected_user`
  once after `runOpening`, only when `runOpening` ran during init. That is the only place Ember suppresses the observer.
- Low, noted, not changed: opening now loads the person's sidebar boards and their button sets, as a manual pick
  already did. That is extra work on old devices when the board is not in the person's set.
- Also found while editing: the observer sets `self_currently_selected`, which decides whether supervisee shares are
  sent with the copy. It was never set on open either; it is now.

## Results

- 9 new tests in `copy-dialogs-open-for-person-test.js`, plus the existing tests for both dialogs: 52 of 52 pass.
- Falsified, each part removed in turn and the file restored from my own copy afterwards:
  - init load removed: 4 tests fail;
  - stale-lookup guard removed: 1 fails;
  - loading guard removed: 1 fails;
  - speaking-as default removed: 1 fails;
  - Set Home Board's `if (!id) return null` restored: 2 fail.
- `lint:js:ci`: no new findings. `ember-template-lint` on both templates: clean.
- Full Ember suite, the CI shards (`pool=include` and `pool=exclude`, both `timingStrict=1`) on one test build:
  - include: 1842 tests, 0 failures, 7 skipped, 5 todo;
  - exclude: 4166 tests, 0 failures, 30 skipped.
  The logs have 26 `[owner-gone]` and 3 `[queued-fetch]` lines, all log-only. None name a copy-board, set-as-home or
  new test.
