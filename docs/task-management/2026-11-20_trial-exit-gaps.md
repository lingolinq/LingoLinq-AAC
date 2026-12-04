# 2026-11-20: two gaps in "Try this Board" trials (SLP picker, back gesture after Home)

Branch: `traci/fix/trial-exit-gaps` (from `develop` at `f581c0066`).

## Where these came from
The stash `try-board trial navigation (uncommitted, 2026-10-11)` (branch
`traci/fix/try-board-trial-navigation`) was an earlier fix for the October tablet report, written before the
trial bar. PR #1141 fixed that report another way. Comparing the stash's behaviours with develop's code left
these not covered; both were then confirmed live on develop before any change.

## Reproduced live on develop (1280x800 touch, develop frontend on 8185 + develop Rails on 5001)
1. **An SLP trying boards for a communicator.** Elena (`elena_rodriguez_slp`) opened the picker for Oliver
   (`/board-picker?user_id=1_40`, `setup_user` oliver_harris), tried Vocal Flair 40, tapped "Try another":
   `/board-picker`, `setup_user` elena_rodriguez_slp, `for_self` true. The next board picked would have
   gone to her own account.
2. **The device back gesture after Home.** Aiden: try Vocal Flair 40, open "places", Home (the tried board),
   browser back: `/lingolinq/board-detail/vocal-flair-40-places_2` with no trial bar, marker still set.

## Facts (CONFIRMED in code)
- The picker's supervisor flow keys off its `user_id` query param (`controllers/board-picker.js`), and
  its route clears it when left (`routes/board-picker.js` resetController). Both exits went to
  `board-picker` with no params: `controllers/user/board-detail.js#try_back_to_picker` (Modern, the bar's
  `onExit`) and `components/trial-bar.js#exit` (Basic).
- Both markers record who the trial is for: Modern `board_detail_try_origin.user_id`
  (`components/board-preview-overlay.js#try_board`), Basic `basic_try_home.user_id`
  (`utils/board_picker_landing.js#mark_basic_try`). The trial bar already tests "someone else" with
  `same_person` (`trial-bar.js#forUserName`).
- Trial membership in Modern is `trial_includes`: the tried board, or a board whose trail
  (`board_detail_nav_history`) contains it. `_trial_home` (Home) resets the trail to `[]`, so a folder
  reached again by the browser has no trail.

## Fix
- `utils/board_picker_trials.js#picker_return_args(trial, appState)`: the picker for the trial's person
  when that is someone else (`['board-picker', { queryParams: { user_id } }]`, the shape
  `controllers/user/index.js` already uses), else `['board-picker']` exactly as before. Used by both exits;
  each reads the marker before the trial is ended.
- `app_state.board_detail_trial_boards` (`{ key: <tried board>, boards: [...] }`): a sync observer in
  board-detail (`_recordTrialBoard`, end-of-file `reopen`) records each board shown while it is part of the
  trial; `trial_includes` also accepts a board in that list, for the same tried board only. Cleared when a
  trial starts (`board-preview-overlay.js`) and in `clear_user_state` (`services/app-state.js`). A separate
  slot rather than a field on the marker: existing tests require the marker object itself to be unchanged.
- Edits in files with `.eslint-todo` rows are on existing lines or at the end of the file.

## Tests
- `tests/unit/controllers/user-board-detail-trial-return-test.js` (4) and
  `tests/unit/components/trial-bar-return-test.js` (2), red first: the three gap tests failed, the controls
  passed.
- Falsified one at a time: Modern exit without the helper, Basic exit without the helper, and
  `trial_includes` without the reached boards each fail exactly their own test.
- Related groups green: board-detail 282, board-picker 35, board_picker 10, trial-bar 25, trial through
  folders 9, try-back 5, clear_user_state 10, board-preview 5.
- Live after the fix: Elena's "Try another" returns to `/board-picker?user_id=1_40` (Oliver's picker); Aiden's
  back gesture after Home shows the "places" folder with the trial bar. No page errors.

## Not done / noticed
- Not carried over from the stash: restoring the picker's search text (category and scroll already return),
  and the stash's Basic speak-mode changes (house button and Exit Boards during a trial); develop's Basic
  behaviour there was not checked.
- The back-gesture fix is Modern only; Basic's trail (`get_history`) was not checked for the same case.
- `npm run lint:js:ci` reports 4 new `lingolinq/no-orphaned-action` findings on clean develop too
  (ai-disclosure.js 168 and 226, sync-details.js 229, user/preferences.js 1319); same counts with this
  branch; not touched here. Whether CI sees them was not checked.

## Local adversary review (2026-11-23)
`/adversary-review-local`, two slices (picker return; reached boards). This is the local substitute; the
canonical `/review-pr` and `/adversary-review` passes have not run on this branch. No Critical or High.

| Severity | Finding | Label | Evidence | Action |
|---|---|---|---|---|
| Medium | After "Try another" for a communicator, the supervisor options dialog ("Choose Oliver Harris's home board", with a one-tap "Quick Assign") opens again over the restored picker, though it was dismissed before the trial | CONFIRMED (live screenshot after the fix) | `routes/board-picker.js` setupController resets `_options_dismissed`; `controllers/board-picker.js:85-89` `show_picker_options` | fix in this PR: keep it dismissed when returning from a trial (`board_picker_restore`) |
| Low | The reached-boards observer can record a half-updated key (new owner + old board name) during a route change, since the route sets `user` (`routes/user/board-detail.js:318`) before `boardname` (`:350`) and `trial_includes` accepts any board while the trail holds the tried board | CONFIRMED mechanism; PLAUSIBLE that the key names a real unrelated board | `controllers/user/board-detail.js` `_recordTrialBoard` | fix in this PR: record only when `here` equals `model.key` |
| Low | A board opened from the Collections drawer inside a trial is now recorded, so it keeps the trial bar after Home; the drawer neither pushes the trail nor ends the trial (`board-detail.js:739` `onSelectBoardFromCollection`). Showing the bar there from a folder is pre-existing | CONFIRMED in code; reachability in a trial not checked | as cited | product decision: end the trial on a Collections jump, as the sidebar does |
| Low | A trial started from the eval report's preview now returns to that communicator's picker, which the SLP did not open | PLAUSIBLE | `utils/recommended_home_board.js:48-60` | check eval-viewer permissions; likely acceptable |
| Low | Speaking as a communicator, a trial for them still returns to the SLP's own picker (`currentUser` is the communicator) | PLAUSIBLE, same comparison as existing `forUserName` / `for_self` | `services/app-state.js:2737-2750` | follow-up if speak-as can coexist with a trial |
| Low | The new tests check only the transition arguments, not the picker's state on return (the dialog above) | CONFIRMED | the two new test files | add with the Medium fix |

## Fix proposals from that review (2026-11-24, reviewed before any edit)

**P1. Keep the supervisor dialog dismissed on return (Medium).**
Facts: the dialog's state is READ in `controllers/board-picker.js:85` (`show_picker_options`); written by
`routes/board-picker.js:18` (false on every entry, deliberate) and the two actions (`:243`, `:246`).
`setupController` runs after Ember has put the `user_id` query param on the controller (to verify in review).
- Proposed: a one-shot slot `app_state.board_picker_options_seen_for` (the communicator's id). Both exits set it
  from `picker_return_args` (null for the plain picker); `setupController` sets `_options_dismissed` to "slot is
  set and equals `controller.user_id`" and always clears the slot. Cleared in `clear_user_state`.
- Alternative rejected: `_options_dismissed = !!board_picker_restore`. That flag is cleared only when the picker
  has a recorded place (`components/board-picker.js:711` returns before arming its timer), so it can go stale
  and hide the dialog on an unrelated visit, for another communicator too.
- Risks: an abandoned return leaves the slot for that same person only, until the next picker entry; a trial
  started from the eval report skips a dialog never seen. "Return to Board Picker Options" reopens it.
- Test: route `setupController` with the slot matching, not matching, absent, and consumed on second entry;
  both exits set it. Mutations: hard-code false in the route; drop the set in each exit; drop the clear;
  drop the id comparison.

**P2. Do not record a half-updated key (Low).**
Facts: the route sets `model` (`routes/user/board-detail.js:317`), `user` (`:318`), then `boardname` (`:350`);
the sync observer fires on `user` with the old `boardname`.
- Proposed: in `_recordTrialBoard`, return when `model.key` is present and differs from `here`.
- Alternative: observe `boardname` only. Rejected: two boards with one slug under two owners do not change it.
- Test: set model, user, boardname in the route's order, trail holding the tried board; the list must not hold
  newOwner/oldBoard and must hold the new board. Mutation: remove the guard.

**P3. A board opened from the Collections drawer ends the trial (decided by Traci, 2026-11-24).**
- Proposed: in `onSelectBoardFromCollection`, after the board-lock check and once a key exists, set
  `app_state.board_detail_try_origin` to null, as `sidebar_jump` does.
- Alternative (trial continues, drawer boards excluded) rejected by the decision.
- Test: select from a folder of the trial, the marker is null and the transition is unchanged; board lock blocks,
  the marker stays; no key, the marker stays. Mutations: remove the line; move it above the lock check.

### Proposal review outcome (2026-11-24)
One `adversary-local` pass, before any edit. P1 accepted. P2 and P3 accepted with changes:
- P3: the drawer lists the board on screen as a selectable row; choosing it opens nothing, so it must not end the
  trial (`key !== model.key`). Adopted.
- P3: the edit drawer (`onSelectBoardFromCollectionEdit`) has the same path. Adopted: same rule, one helper
  (`_end_trial_for_drawer_board`).
- P2: a failed load's model has no key and passed the proposed guard. Adopted as "a model is set and its key is not
  `here`", which needs no change to the existing tests (they set no model; the route always does, first).
- Accepted as is: a drawer board that fails to load has still ended the trial, as a sidebar board does; a "Try
  another" that is abandoned leaves its one-shot for that one person until the next picker entry.

### Implemented
- `utils/board_picker_trials.js#return_to_picker` (both exits), `routes/board-picker.js#setupController`,
  `_recordTrialBoard` guard, `_end_trial_for_drawer_board`, `clear_user_state`.
- Tests: `user-board-detail-trial-drawer-test.js` (10), `board-picker-return-options-test.js` (5), and one in
  `app-state-clear-handoffs-test.js`. Red first (8 failed for the traced reasons). 12 mutations, each caught.
- Related groups: 391 tests, 389 pass, 2 skips, 0 fail. The full suite was not run locally.
- Live (Elena, trial for Oliver): after "Try another" the dialog stays dismissed; a fresh visit offers it; in the
  "places" folder, choosing the current board in the drawer keeps the bar, another board ends the trial. No page
  errors. The edit drawer, Basic's exit and the PIN path were checked by unit test only.

### Before the PR (2026-12-03)
- Merged develop (90 commits; the only conflict was the end of `learnings-archive/2026-11.md`, both sections kept).
- Full frontend suite on the merged branch: 5522 tests, 5480 pass, 37 skip, 5 todo, 0 fail.
- Live, after the merge: with a Speak Mode PIN set, "Try another" asks for it, cancelling keeps the trial and
  leaves no one-shot, and the right PIN returns to Oliver's picker with the dialog closed; in Basic view, "Try
  another" returns to Oliver's picker with the dialog closed; in the editor, a board chosen from the edit drawer
  ends a trial (marker set by hand on Elena's own board, since a trial board is not normally editable in place).
  Elena's preferences were put back afterwards.
- `/review-pr` (canonical senior-dev pass; REVIEWED=range origin/develop (4588dc0b4) ... origin/traci/fix/trial-exit-gaps
  (44b1357e4)): approve with follow-ups, nothing blocking. Its first follow-up (the reached list survives a trial
  started some other way) does not hold: `board-preview-overlay.js#try_board` is the only writer of a trial marker,
  and it clears the list. The others are the Low items already listed above. `/adversary-review` was not run:
  this is a normal (single-review) PR under root CLAUDE.md "Before a PR".

### After the device link (2026-12-04)
- `/review-pr` (canonical senior-dev pass; REVIEWED=PR lingolinq/LingoLinq-AAC#1468 at
  2aec8022dd0f32289b1314c14e681a8f121386e0): approve with follow-ups, nothing blocking. Its follow-ups were checked:
  CI is green at that commit, the desktop layout was checked live, the personas are the local seed accounts, and the
  link stays visible in Focused View (decided by Traci). The Codex connector review covered d7b9f89a7, before this
  commit, with no findings.
- Live: "View Device List" shows in Gentle and Focused View at 1280 and 390 px and opens "My Devices"; no page errors.
