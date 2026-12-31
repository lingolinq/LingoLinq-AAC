# "Speak as" ends when Speak Mode ends

Follow-up from the reviews of #1706. Found and confirmed on dev 2026-12-30.
Traci, 2026-12-30: "yes, start the speak as fix and change that test."

## The bug

A supporter picks "Speak as" for a communicator, leaves with "Exit Boards", then opens their own board or taps
Speak. They are still speaking as the communicator, and the words are logged under the communicator. Nothing on
screen says so.

## Facts (develop at b307ff582 merged with #1706 at 9c55ebbc8; lines in `app/frontend/app/services/app-state.js`)

**(a) Where the choice is READ**
- CONFIRMED: `set_current_user` (`:2736-2748`) makes `currentUser` the `speakModeUser` whenever Speak Mode is on.
- CONFIRMED: `toggle_speak_mode` (`:1469`, `:1480`) and `toggle_mode` (`:1650-1652`) read it on entry.
- CONFIRMED: usage events carry `speaking_user_id` (from `currentUser`, `:3146`), replaced by the stored
  `referenced_speak_mode_user_id` when there is one (`utils/_stashes.js:739-742`).
- CONFIRMED: the Modern board page turns Speak Mode on by itself (`routes/user/board-detail.js:571-574`), so simply
  opening a board reads the leftover choice.

**(b) Every way a choice outlives its session**
1. CONFIRMED (dev clicks): normal exit. The cleanup (`:3296-3317`) clears `referenced_speak_mode_user` and both stored
   ids, not `speakModeUser`.
2. CONFIRMED (dev clicks): the premium pop-up is left by its link. `set_speak_mode_user` stored the choice first
   (`:2386-2394`); Speak Mode never opened, so the cleanup never runs. "Model for" sticks too.
3. CONFIRMED (dev clicks): the page is reloaded while that pop-up is up. The stored ids are restored at start
   (`:564-575`) whatever the mode is.
4. CONFIRMED by reading, noted before in `2026-12-13_basic-try-normal-mode.md` F3: a session cut off by a closed tab
   leaves `current_mode` 'speak'. The restore puts the person back, then the home page calls `clear_mode` (`:1628`),
   which ends the mode but not the choice.

**(c) Claims about other files**
- CONFIRMED: leaving is MEANT to end "Speak as": `tests/unit/services/app-state-modeling-exit-test.js`, `"speak as" is
  released on the way out as well`. It never checks `speakModeUser`.
- CONFIRMED: `tests/utils/app_state-test.js` `set_current_user - should update user based on observed attributes`
  turns Speak Mode off and on and expects the same person back. It contradicts the test above. It fails with fix 1;
  changing it is approved (quote above).
- CONFIRMED: editing a board is not leaving. The cleanup skips mode 'edit', and the edit route puts 'speak' back
  (`routes/user/board-detail/edit.js:159`).

## Candidate fixes

**A (chosen). End the choice where the session ends or is given up**, through one method, `release_speak_choice`
(clears `speakModeUser`, `referenced_speak_mode_user`, `modeling_for_self` and the two stored ids):
1. the exit cleanup calls it, still skipped for 'edit';
2. `after_speak_reminder` (added by #1706) calls it when the pop-up ends with anything but `true`, only if Speak Mode is
   off and the person chosen is still the one the pop-up was about;
3. `setup_controller`, before the restore: if the saved mode is neither 'speak' nor 'edit', forget the stored ids;
4. `clear_mode` calls it, and the restore drops its answer if the stored id changed while it was loading.

**B. Store the choice only once Speak Mode opens.** Cleaner on paper, but entry reads it (`toggle_mode`,
`toggle_speak_mode`, `home_in_speak_mode`), so it would mean passing the person through all of them. Rejected: much
larger change to core communication.

**C. One line: clear `speakModeUser` in the exit cleanup.** Simplest. Fixes cause 1 only. Rejected as incomplete.

**D. Clear on every finished page change with Speak Mode off.** Rejected: a slow page can finish after the person has
picked someone, and would undo the pick.

## Risks

- `speak_mode` is also false whenever `currentBoardState` is empty (`:3491-3493`). If that happened briefly while switching from
  one communicator to another, the cleanup would now drop the new choice. Today it already drops the other three
  values. To check in the browser, in both views.
- A supporter who relied on leaving and coming back as the same communicator must pick again. That is what the
  existing test and "Model for" already do.

## Open questions

- Does anything read `speakModeUser` on purpose after Speak Mode is off? None found by grep.
- Depends on `after_speak_reminder`, so #1706 has to merge first.

## Tests (written before the fix)

`tests/unit/services/app-state-speak-choice-test.js`: exit then own board; edit round trip keeps the choice; link out of
the pop-up; Okay keeps it; a newer pick is not undone; start-up in 'default', 'speak' and 'edit'; `clear_mode`.
Mutations that must turn it red: each of the four parts removed, one at a time.
