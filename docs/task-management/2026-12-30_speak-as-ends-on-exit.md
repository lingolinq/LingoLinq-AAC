# "Speak as" ends when Speak Mode ends

Follow-up from the reviews of #1706. Found and confirmed on dev 2026-12-30.
Traci, 2026-12-30: "yes, start the speak as fix and change that test."

## The bug

A supporter picks "Speak as" for a communicator, leaves with "Exit Boards", then opens their own board or taps
Speak. They are still speaking as the communicator, and the words are logged under the communicator. Nothing on
screen says so.

## Facts (develop at b307ff582; lines in `app/frontend/app/services/app-state.js`)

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
4. CONFIRMED by reading: a session cut off by a closed tab leaves `current_mode` 'speak', and the restore puts the person
   back. Home then ends the mode (`clear_mode`, `:1628`) but not the choice; other start pages end neither.
   (`2026-12-13_basic-try-normal-mode.md` F3.)
5. CONFIRMED (proposal review, then in the browser): the chosen person's board never opens (error, or Back while it loads).

**(c) Claims about other files**
- CONFIRMED: leaving is MEANT to end "Speak as": `tests/unit/services/app-state-modeling-exit-test.js`, `"speak as" is
  released on the way out as well`. It never checks `speakModeUser`.
- CONFIRMED: `tests/utils/app_state-test.js` `set_current_user - should update user based on observed attributes`
  turns Speak Mode off and on and expects the same person back. It contradicts the test above. It fails with fix 1;
  changing it is approved (quote above).
- CORRECTED by the proposal review: editing a board is not MEANT to be leaving, but closing the editor passes through
  'default' (`global_transition` -> `toggle_edit_mode` -> `toggle_mode('edit')`), so the exit cleanup runs before
  `routes/user/board-detail/edit.js:159` puts 'speak' back. On dev, "Model for" is already lost this way.

## Candidate fixes

**Chosen: end the choice with its session, and number the picks** (from the proposal review). All in `app-state.js`:
1. The exit cleanup lets go of everyone (`release_speak_choice`), except while the editor is closing back to a board
   (`_closing_editor`, set when the page change starts).
2. When a page change ends on a page that is not a board, whoever was picked before it started is let go
   (`speak_page_change_done`). A pick made since then has a new marker and is kept, even for the same person.
3. At start the stored choice comes back only into Speak Mode or the editor (`restore_speak_choice`), and not if it ended
   while the person was loading.
4. Speak Mode opened for yourself at sign-in lets go of everyone (`speak_mode_asked_for`).
5. Asking for Speak Mode from a Modern board now keeps it on when that page is left (`speak_opened_by_board_page`).
   Without this, switching to someone whose board opens in Basic would end their session on the way. It also fixes their
   board opening in normal mode.

**First proposal, replaced:** let go when the premium pop-up ends without `true`, in `clear_mode` and in the exit cleanup.
The review showed it ended "Speak as" on closing the editor, on switching to a Basic communicator, and on a double tap.
The first two were reproduced in the browser. It also needed #1706.

**Only clearing `speakModeUser` in the exit cleanup.** Simplest. Rejected: fixes the normal exit only, and has the first
two problems above.

**Store the choice only once Speak Mode opens.** Rejected: entry itself reads it (`toggle_mode`, `toggle_speak_mode`,
`home_in_speak_mode`), so it is a much larger change to core communication.

## Unchanged on purpose

- Reopening the app on a communicator's board after closing the tab mid-session still speaks as them, like a reload.

## Tests

`tests/unit/services/app-state-speak-choice-test.js` and `tests/unit/routes/board-detail-speak-entry-test.js`, red before
the fix. Each of twelve breaks of the fix turned at least one test red. `app_state-test.js` `set_current_user`: the person is
now picked again before the second Speak Mode, and the test checks that leaving ended the first pick.

## Code review round (adversary review of the fix, no Critical or High)

- Fixed: a board that fails to load in the middle of a session ended the choice. It is kept while the mode is still
  Speak Mode (`speak_page_change_done`).
- Fixed: people following the session are told it ended before the choice is let go (after `sync.end_follows()`).
- Fixed: "is this a board page" uses the shared `is_board_page` (`utils/board_view.js`), and the
  `speak_opened_by_board_page` flag has its own test.
- Left as is: two tabs open at once share the stored choice, as before.

PR review round (red team on #1720, no Critical or High; each finding checked in the code):

- Fixed: on Modern, "Go to Home Board" on the error page opened the supporter's own board as the communicator, because the
  error page counts as a board page. It now opens the communicator's home board and the session goes on; when that is the
  board that failed, or they have none, the choice ends first (`home_from_failed_board`).
- Fixed: `leave_unsaved_board` sends you to your own home board, also when the connection drops while online. The choice
  ends there (`utils/board_device_copy.js`). This was listed below as an offline follow-up.
- Fixed: the editor tests now also leave Speak Mode afterwards, so a `_closing_editor` that is never reset turns them red.
- Needs #1706: "Okay" and "Close" on the premium pop-up throw before Speak Mode opens, so the choice stays until a page
  that is not a board.
- Open question: Back to the caseload ends the choice, and Forward then opens the communicator's board as yourself.

Second review round (a separate reviewer on `b632e3d35` only, no Critical or High; findings 1 and 2 confirmed in the code,
both introduced by that commit):

- Fixed (Medium): being sent to your own saved board cleared `modeling_for_self` even when nobody was picked.
- Fixed (Medium): `root_board_state` still held the communicator's home, so Home opened their board as the supporter. The
  error page's Home button had the same gap.
- Fixed (Low): Home pressed right after a reload, while the person is still loading, missed the stored choice.
- All three go through `speak_on_as_yourself` (`services/app-state.js`): nothing happens when nobody is picked; otherwise
  the choice is let go and Home points at your own home board. Five test cases were red before it. Browser results are below.
- Not fixed (Medium): a connection drop mid-session lands on the supporter's own board even when the communicator's home
  board is on the device.
- Not fixed (Low): "Go to Home Board" can do nothing, e.g. when its target is the board that just failed.
- Not fixed (Low): no test for `go_home` with a live `currentBoardState`, or for a picked person with no home board.

## Browser check (production build of this branch, served to a test browser on dev, server saves blocked)

| Steps | dev | fixed |
|---|---|---|
| Speak as, Exit Boards, own board or Speak | communicator | yourself |
| Model for, Exit Boards, own board | not run | yourself |
| Speak as in Basic view, Exit Boards | communicator | yourself |
| Speak as or Model for, premium pop-up left by its link, own board | communicator | yourself |
| Same, page reloaded while the pop-up is up | communicator | yourself |
| Speak as, their board fails to open, own board | not run | yourself |
| Speak as, open and close the board editor | communicator | communicator |
| Model for, open and close the board editor | not run (Speak as: target lost) | still modeling |
| Own Modern board, switch to a communicator who uses Basic | normal mode | Speak Mode as them |
| Speak as one communicator, then another | not run | the second one |
| Reload in the middle of Speak as | not run | still the communicator |
| Speak as, their home board fails to open, "Go to Home Board" | communicator (this branch before the review fix) | yourself |
| Model for, the same | not run | yourself |
| Speak as, another board fails, "Go to Home Board" | not run | their home board, still the communicator |
| A board fails to load in the middle of Speak as | not run | choice kept; it ends on going back to the home page |

Second review round, before (the build without `speak_on_as_yourself`) and after (production build of `86c37229d`), 2026-12-31:

| Steps | before | after |
|---|---|---|
| Speak as, connection drops, sent to your own board, then Home | their home board, as yourself | your own home board, as yourself |
| Modeling for yourself with nobody picked, connection drops | modeling turned off | still modeling |
| Speak as or Model for, their home board fails, "Go to Home Board" | Home still stored as their board | Home stored as your own board |

Home right after a reload, while the person is still loading, was not clicked: unit test only.

The browser runs changed a setting on the shared demo account: the app saves the whole user record right after sign-in,
so an edit made only in the browser's copy of the user is stored. The view was put back. A check that edits the user in
the browser must refuse user saves before sign-in, not after.
