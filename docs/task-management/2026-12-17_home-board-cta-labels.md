# #1032: "Set as Home Board" buttons that copy without asking say so

Branch `traci/fix/home-board-cta-labels`, from develop `ffaaa4fc5`.

## Decision (Traci, 2026-12-17)

Option 4 of four: guided paths keep copying in one click but their label says a copy is made; the board page's
"Set Home Board" dialog keeps both choices ("Use the Existing Board" / "Make My Own Copy"). Behaviour does not change;
labels do. No feature flag (a wording fix to shipped buttons).

## Inventory (develop `ffaaa4fc5`, read 2026-12-17)

Every surface that sets someone else's board as a home board:

| Surface | Label | Behaviour |
|---|---|---|
| Board preview, pick mode (`board-preview.hbs:102-103`; tour picker or `recommend` preview, `board-preview.js:163`) | "Set as Home Board" (`set_as_home_board_cta`) | copies or reuses an owned copy, no question (`board-preview-overlay.js:339`, `utils/board-copy.js:129`) |
| Trial bar (`trial-bar.hbs:7-12`) | "Use this board" / "Use this board for %{user_name}" | same helper, no question (`trial-bar.js:82`) |
| Modern Boards page Set Home Board mode; Basic "Assign/Change Home Board" (`utils/basic_home_assign.js`) | dialog `confirm-home-board-copy` | asks; copy is the only way on |
| Board Actions (`board-actions.js:233`), Basic opener (`controllers/application.js:1034`), board page menu (`controllers/user/board-detail.js:8448`) | dialog `set-as-home` | asks; "Use the Existing Board" or "Make My Own Copy" |
| Start talking now (`utils/tours/start_talking.js`) | no button of its own for the copy | sign-up starter path; out of scope |

The issue's own line numbers (2026-09-20) are stale; the table above is current.

## Learnings consulted

- `learnings-archive/2026-12.md` 2026-12-06 "check reachability before designing a fix": each row above was traced from
  its template condition.
- `learnings-archive/2026-12.md` 2026-12-08 sticky notices: not touched by a label change.

## Wording (Traci, 2026-12-18: "proceed" on the proposal)

- Board preview pick mode: "Copy as Home Board" (`copy_as_home_board_cta`).
- Trial bar: "Use a copy of this board" (`trial_bar_use_copy`), "Use a copy for %{user_name}" (`trial_bar_use_copy_for`).
- A board the person owns (key `<user_name>/...`, `utils/board-copy.js#belongs_to`) keeps the old label. A library
  board the person already has a copy of still says "copy": finding that copy is a server lookup at click time
  (`findExistingUserCopy`), too costly for a label, and the result (their copy is the home board) matches the words.

## Work

- `belongs_to(key, user_name)` in `utils/board-copy.js`; `basic_home_assign.js` now uses it for its own identical check.
- `board-preview.js#pick_copies` reads `setup_user || currentUser`, as `pick_for_home` does.
- `trial-bar.js#copies` reads the mark's `user_name`, falling back to the signed-in user for older marks.
- The `belongs_to` import sits below the component in `board-preview.js` so the legacy `.eslint-todo` fingerprint at
  line 17 does not shift (precedent: the bottom imports in `utils/board-copy.js`).

## Tests

- New: `tests/integration/home-board-copy-labels-test.js` (7 tests). Green on `d0a4307b6`.
- Targeted runs on that build: trial-bar 26/27, board-preview pick mode 5/5, basic home assign 4/4, board-copy 15/15.
- The trial-bar failure was `tests/integration/trial-bar-wording-test.js`: it asserted the old "Use this board" for a
  library board, the wording this change replaces. Traci approved changing its expected string (2026-12-18, `cab2e5a1c`).
- Final targeted run on `cab2e5a1c`: #1032 7/7, trial-bar 27/27, board-preview 7/7, basic home assign 4/4, board-copy 15/15.
- Mutant (both templates back to develop, `belongs_to` returning false; one build): 4 of 7 new tests fail, the 4
  predicted (ownership check, both trial-bar copy labels, the setup-user preview case). The 3 that stay green assert the
  OLD label for owned boards and the always-copy library case, which that mutant leaves true. Undone with
  `git checkout HEAD --`; tree clean after.
- Lint: `lint:js:ci` new=2, both in files this branch does not touch (`copy-board.js:347`, `device-settings.js:54`
  `no-orphaned-action`): the plugin reads the main checkout through the `node_modules` symlink, which is at develop
  `ef5897d11` (12-07), where those actions are not yet referenced. `lint:hbs` clean.

## Adversarial review (adversary agent on `cab2e5a1c`): ship with conditions, nothing blocking

- Medium, CONFIRMED by me: the three new keys were in no locale file, so 12 languages would show English where the old
  keys were translated in all 13. Added to `en.json` by hand (precedent #1563); the other 12 are Omer's (#1525).
- Low, CONFIRMED: no trial-bar test had the two people differ. Added; falsified with the reviewer's mutant (label from
  the signed-in user only): that test alone failed under it; on `1054e0f1a` #1032 8/8 and trial-bar 27/27.
- Low: other one-click copies not in the inventory. Reachable: the board picker's "Assign a Home Board For Me"
  (`tour-board-picker.hbs:19`, `templates/board-picker.hbs`; copies the starter through
  `utils/assign-vocal-flair-home.js:60`). Not reachable: `board-selection-tool.hbs` "Make This my Home Board" sits behind
  `/setup` and `/search/home`, both redirected in `beforeModel` (learnings 2026-12-06). Traci, 2026-12-18: "Assign a Home Board
  For Me" stays as it is; someone who asks to have a board assigned for them is not told how it is done.

## Open

- New i18n keys: translations are Omer's (#1525); post the new keys there with Traci's OK.
