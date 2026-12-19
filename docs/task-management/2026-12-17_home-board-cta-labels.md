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
  (Correction from the second review: for yourself, that button opens the recommended-board preview
  (`controllers/board-picker.js:255-258` -> `openRecommendedHomeBoard`), not `assign-vocal-flair-home.js`; only the
  supervisor branch copies straight away.)

## Second adversarial review (PR #1588 head `ea4ff258d`), posted on the PR

- Medium, CONFIRMED: "Assign a Home Board For Me" for yourself opens the `recommend` preview, which this PR had
  relabelled "Copy as Home Board". Traci: exempt it. The board picker now passes `assign_for_me` through
  `openRecommendedHomeBoard` -> `modal.board_preview` -> the modal service's `boardPreview` -> `board-preview-overlay.hbs`
  -> `BoardPreview @assignForMe`, and `pick_copies` is false for it. The evaluation report's preview and the tour
  still say "Copy as Home Board". Trying the board from that preview and using it from the trial bar still says
  "Use a copy": that is the trial bar's own button, outside this exemption.
- Medium, CONFIRMED: the PR conflicted with develop on this archive (#1584 also appended), so CI never ran. My
  pre-PR merge check had reported clean; it was wrong. Merged develop (no force-push), both sections kept.
- Low, CONFIRMED: no test rendered the preview button. Added three rendering tests (library, owned, assign-for-me)
  and one test per hop of the marker.
- Lint: the two property additions in `utils/modal.js` and `services/modal.js` first went on new lines, which shifted
  10 legacy `ember/no-runloop` rows; they now sit on the existing `recommend:` lines. The new tests' redundant
  `settled()` after `render()` and an `&&` inside an assertion were fixed in the same commit (no assertion weakened).
- Runs on `6975bfe60` (develop merged): #1032 14/14, trial-bar 27/27, board-preview 10/10, recommended_home_board 9/9,
  board picker 4/4, basic home assign 4/4, board-copy 15/15. `lint:js:ci` new=2 (the main-checkout artifacts above),
  `lint:hbs` clean.
- Mutants (one script, `git checkout HEAD --` after each, tree clean after): round 1 (preview template back to
  develop, the marker dropped at the opener, `utils/modal.js` and the modal service) failed exactly the library
  render test and the three hop tests; round 2 (`pick_copies` ignoring `assignForMe`) failed exactly the
  assign-for-me render test.
- Not tested: `controllers/board-picker.js:258` passing the marker and `board-preview-overlay.hbs:66` binding it
  (one line each, read at HEAD); a dev check after merge covers the whole path.

## Third adversarial review (marker commits, local `2880cd0f9`) and "make it consistent"

- Low, CONFIRMED: the board picker passing the marker and the overlay binding it had no test, though a test comment
  claimed every hop was tested. Both now tested; comment corrected.
- Low, CONFIRMED: two preview render tests passed even if the stubbed board never loaded (a loading model has no key,
  so `pick_copies` is true). Each render test now first asserts the board's title.
- Low: after "Assign a Home Board For Me", "Try this Board" led to a trial bar reading "Use a copy of this board", and
  the setup message says "Copying the full board set to this account..." (hidden by the full-screen cover, possibly
  read by screen readers; not tested with one). Traci: make it consistent. `try_board` now writes `assign_for_me` on
  both trial marks (Modern `board_detail_try_origin`, Basic via `mark_basic_try`), `trial-bar.js#copies` is false for
  it, and `board-preview-overlay.js#show_copy_explainer` hides that sentence ("Setting up your board..." stays).
- `show_copy_explainer` sits at the end of the component so the overlay's `.eslint-todo` rows (114-203) keep their lines.
- Runs on `d07909144`: #1032 20/20, trial-bar 27/27, board-preview 10/10, recommended_home_board 9/9, board picker
  5/5, board_picker_landing 12/12, basic home assign 4/4, board-copy 15/15. `lint:js:ci` new=2 (main-checkout
  artifacts), `lint:hbs` clean.
- Mutants, one round (all six steps broken at once, each aimed at a different test): exactly the six new tests failed.
  Tree clean after. Not tested: the `{{#if this.show_copy_explainer}}` wrapper in the template (one line).

## Fourth adversarial review (`d07909144`) and the last round

- Medium, CONFIRMED, my error: hiding the copying explainer also dropped its "This can take several minutes", the
  reassurance added because a spinner alone read as a hang (comment at `board-preview-overlay.hbs` above it). The
  "Assign a Home Board For Me" route now says "This can take a few minutes." (`setting_up_your_board_wait`, en.json).
  Lesson: when hiding a sentence for one reason, check what else it carries.
- Low, CONFIRMED: the setup message was tested only through its computed, and Basic's `try_board` was not driven.
  Both now tested by rendering the overlay mid-pick (copy lookup held open by a stub) and by `try_board` with a
  classic-view user.
- Low, CONFIRMED (pre-existing): Basic's More menu still offered Set as Home (the "Make a New Copy" dialog) during your
  own trial; the header button and Modern hide it. Traci: include. `templates/application.hbs` menu condition now adds
  `(not (basic-try-home "self"))`. Not covered by a test (application template).
- Low, left as they are (Traci): the trial bar's failure message names the copy; "Recently tried" reopens a preview
  without the marker.
- Runs on `d9afeea01`: #1032 23/23, trial-bar 27/27, board-preview 10/10, recommended_home_board 9/9, board picker
  5/5, board_picker_landing 12/12. Mutants (the time-line branch removed; Basic `try_board` not passing the marker):
  exactly the two aimed tests failed; tree clean after. `lint:js:ci` new=2 (main-checkout artifacts), `lint:hbs` clean.
- Review rounds stop here (Traci, 2026-12-18); CI and Codex review the final head on the PR.

## Fifth adversarial review (`0ab74347b`): the leftover Basic trial

- Medium, CONFIRMED: only `trial-bar.js#_endTrial` cleared `basic_try_home`, and `basic_try_for` matches any board whose
  browse history holds the tried board. Leaving a trial another way (Exit Boards, the sidebar) kept the record, so a
  later board reached with that trail counted as in the trial: the header (since 2026-10-14) and, with this branch's
  menu change, the menu hid Set as Home there. Traci: fix it in this PR.
- Fix: `routes/user/board-alt.js#deactivate` clears it, like Modern's `resetController`. Folder hops stay on the route
  (no `user.board-alt` loading substate exists), and every reader of the record (`trial-bar.js`,
  `utils/board_picker_trials.js`) runs before leaving.
- Low, CONFIRMED: the header and menu conditions were written twice (how they drifted in October). Both now read
  `helpers/basic-offers-set-home.js`; `helpers/basic-try-home.js` is unused by templates, left in place.
- Red tests first (`0544a384a`), fix `21235bac6`. Runs: new 2/2 and 3/3, basic-try-home 3/3, freshness wiring 3/3,
  board-alt 15/15, #1032 23/23, trial-bar 27/27, board_picker_landing 12/12. Mutant (route clear removed, helper ignores
  the trial): exactly the 3 aimed tests failed; tree clean after. Not tested: both template sites calling the helper.

## Sixth adversarial review (`21235bac6`)

- Medium, CONFIRMED: the board sidebar (and swiping between its boards) opens another root board without leaving
  `user.board-alt`, so the route exit did not run: on the tried board, Speak Mode, a sidebar board, then out of Speak
  Mode showed the trial bar on that unrelated board. `app-state.js#jump_to_board` now ends the trial on a `sidebar` or
  `swipe` jump (the same branch that records `last_root`); a folder jump keeps it.
- Low, CONFIRMED: the route exit would end the trial on every slow folder hop if Basic ever gets a loading page (Modern
  hit this: loading page 2026-09-13, exception 2026-11-15). `deactivate` now spares `user.board-alt_loading`, as Modern
  does. Tested by calling `deactivate` with that transition.
- Low, CONFIRMED: nothing rendered the shared gate. New render test follows the trial, the board and the home answer.
- Low, CONFIRMED, intended: any trip off the Basic board page (picker, Profile, Back) now ends the trial, as Modern's.
  Stated in the PR body.
- Red tests first for the sidebar (`510caadbd`), fix `a3abe04ec`. Runs: trial ends 3/3, sidebar 3/3,
  basic-offers-set-home 4/4, basic-try-home 3/3, jump_to_board 10/10, freshness wiring 3/3, board-alt 15/15, #1032
  23/23, trial-bar 27/27, board_picker_landing 12/12. Mutants (sidebar clear removed, loading guard removed, helper
  ignoring the trial): exactly the 5 aimed tests failed; tree clean after. Still not tested: that both template sites
  call the helper (the application template is not rendered in tests).

## Open

- Post `setting_up_your_board_wait` on #1525 with Traci's OK.

- New i18n keys: translations are Omer's (#1525); post the new keys there with Traci's OK.
