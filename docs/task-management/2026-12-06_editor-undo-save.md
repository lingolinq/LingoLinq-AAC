# Board editor: Undo does not undo what Save stores (2026-12-06)

From the 2026-12-04 handoff (`~/lingolinq-handoff/2026-12-04-1424-1427/HANDOFF.md` section 2.1). Not filed as an
issue (Traci's preference: resolve, not file). Branch `traci/fix/editor-undo-save` from develop b58bf1c12.

Learnings consulted: `learnings-archive/2026-11.md` "A delayed edit and undo/redo" (its last line asks for a
browser undo-then-Save before trusting an undo fix), `learnings-archive/2026-12.md` "Undo a fix before trusting its
e2e test".

## Reproduction (Playwright, local stack, `e2e/editor-undo.spec.js`, users from `users-save-waits.rb`)

Edit button 4's label ("dog") in its tile label field, press Enter, Undo, Save, read the board back from the server.

| View | Edit | Field after Undo | Saved |
|---|---|---|---|
| Modern | "dogx" | dogx | dogx (wrong) |
| Modern | cleared | empty | the button is gone from the board (PUT had 3 buttons) |
| Basic | "dogx" | dog | dog (right) |
| Basic | cleared | dog | dog (right) |

**Corrected 2026-12-10: Basic does fail.** The two Basic rows above are what the first probe saw, but Basic fails too
(see "Basic, revisited"). Why those first runs passed is not known.

## Fact sheet

- **(a) Where Save reads the label.** `process_for_saving` reads each button from the controller's
  `ordered_buttons` (`utils/edit_manager.js:2237`, label at `:2261`). A button with no label and no picture is not
  written (the `if(label || image_id)` branch), which is why the cleared case loses the button. CONFIRMED.
- **(a) What Undo restores.** `undo`/`redo` set `ordered_buttons` to a `clone_state` copy and nothing else
  (`edit_manager.js:1324-1347`). The probe saw that write carry "dog". CONFIRMED (probe, `ctrlSet` from `Class.undo`).
- **(b) Writers of `ordered_buttons` after Undo, Modern.** Exactly one more: `_shift_label_observer` observes
  `ordered_buttons` (`controllers/user/board-detail.js:2886-2894`) and `_apply_shift_to_ordered_buttons`
  (`:2846-2884`) relabels every button from `board.contextualized_buttons(...)`, replacing the array when any label
  differs. CONFIRMED (probe stack: `_apply_shift_to_ordered_buttons` <- `_shift_label_observer`, array identity
  changed, field then showed "dogx").
- **(b) Writers of `board.buttons` during editing.** `change_button` writes each edited attribute into the matching
  `board.buttons` entry and clears `last_cb`/`fast_html` ("Sync changes to board.buttons", `edit_manager.js:1516-1546`).
  Undo/redo never write it back. CONFIRMED.
- **(c) `contextualized_buttons` reads `board.buttons`.** `contextualized_buttons` -> `translated_buttons`, which reads
  `this.get('buttons')` (`models/board.js:549`, `:627`), cached in `last_cb` which `change_button` cleared.
  CONFIRMED.
- **Root cause.** Undo restores `ordered_buttons` but leaves `board.buttons` holding the edit. Modern's shift observer
  then copies the stale `board.buttons` labels back over the restored ones, so the editor shows and Save stores the
  edit. CONFIRMED.
- **Basic (corrected 2026-12-10).** `find_button` (`edit_manager.js:1410`) overwrites the label of the button it returns
  with the one from `board.contextualized_buttons`, so from the same stale `board.buttons`, unless the button is
  `user_modified`. Many editor actions call it. CONFIRMED that the code does this and that the restored button object
  goes from the old label to the edited one within 17 ms of Undo; which caller does it in each run was not captured.

## Proposal

Candidates:

- **A. Undo and redo restore `board.buttons` too.** `clone_state` keeps a deep copy of `board.buttons` with each
  snapshot; `undo`/`redo` put it back (and clear `last_cb`/`fast_html`, as `change_button` does) before setting
  `ordered_buttons`. A media landing that patches redo copies (`pending_media.js` `land_media_in_snapshots`) patches
  the copy's `board.buttons` entry the same way. Exact: every reader of `board.buttons` (the shift observer, focus-word
  dimming, `fast_html`) sees the state the person went back to.
- **B. After undo/redo, write the restored buttons back into `board.buttons`** with `change_button`'s sync loop
  (extracted). No snapshot change, but a key the older state lacks (a label on a button that had none) has to be
  deleted from `board.buttons`, and that loop only knows how to set keys; deleting from a mapping it did not build is
  the riskier half.
- **C. Stop the shift observer relabelling in edit mode.** Smallest, fixes the symptom seen, but leaves
  `board.buttons` stale for its other readers. Rejected: not the root cause.

Chosen: **A**. Risks: a state array copied without its `board_buttons` property would restore nothing (checked:
`history`/`future` only `concat` and `pop`, so identity is kept); memory grows by one copy of the button list per
undo step (small next to the `Button` copies already kept). Unresolved: see "Adversarial review and retest".

Tests: the Playwright spec (Modern "dogx" and cleared, Basic both as guards), red now; a unit test in
`tests/utils/edit_manager-test.js` that undo and redo restore `board.buttons`. Mutation that must make them fail:
drop the `board.buttons` restore from `undo`.

## Implementation

- `utils/edit_snapshots.js` (new): `snapshot_board_buttons`, `restore_board_buttons` (in place, clears
  `last_cb`/`fast_html` as `change_button` does), `land_in_board_buttons` (a landing's `image_id`/`sound_id` into the
  redo states' copy).
- `utils/edit_manager.js`: same-line edits only (import, `clone_state` return, `undo`, `redo`), so its line-anchored
  `.eslint-todo` rows stay put. `utils/pending_media.js`: `land_media_in_snapshots` calls `land_in_board_buttons`.

## Verification

- **Browser (Playwright, `--project=editor-undo`, 6 tests):** Modern and Basic, undo of "dogx", undo of a cleared
  label, redo after undo; each checks the field and the label read back from the server. Before the fix (probe on
  b58bf1c12): Modern red on both undo cases. After: 6 of 6 pass.
- **E2E falsified:** `restore_board_buttons` made a no-op in the running app (grep confirmed the built asset had the
  mutant): all three Modern tests red at the field check. Restored with `git checkout` of the committed file.
- **Test settle:** in Modern, a label edit made right after edit mode opens left `editManager.history` empty (3 of
  3 tests in one run), so it was not undoable; the spec waits for network idle plus 1.5 s before editing. Observed, not traced.
- **Unit test correction (my own new test, before it ever passed):** "does not share objects" first assumed a
  second label edit after undo makes its own undo step. `save_state` merges it into the previous step because
  `lastChange` still matches; in the browser the label field's focus calls `clear_text_edit()` first
  (`components/label-field.js` `handleFocusIn`), so the test now does the same.
- **Lint:** `lint:js:ci` new=1, in `app-navbar-authenticated-inner.js`, a file this branch does not touch: the
  orphaned-action rule reads the main checkout's tree (memory "worktree checks read main"). Not from this change.
- **Unit, green:** `ember test --filter "/editManager|pending media|during an upload|board.buttons follows/i"`:
  162 tests, 161 pass, 1 skip (the existing skipped test in this group), 0 fail. (Two earlier runs never started:
  another session's `ember test` held port 7357.)
- **Unit, falsified:** both `restore_board_buttons` and `land_in_board_buttons` made no-ops: the four
  "board.buttons follows undo and redo" tests red, 157 pass. Only `land_in_board_buttons` a no-op: exactly the
  landing test red ("puts a picture that lands after undo into board.buttons when redo brings it back"). It cannot
  go red under the first mutant, because without the restore `board.buttons` keeps what `change_button` wrote.
  Restored from a copy each time.
- **Not run:** the full Ember suite (CI runs it).

## Basic, revisited (2026-12-10)

Session "1424" reported that Basic reproduces (issue #1492 section 1), against this log's first conclusion.

- Their steps, on this branch with separate users (button 1, "dog" saved, reload, "cat", Undo): fix on, 6 of 6 saved
  "dog"; fix off (`restore_board_buttons` a no-op), 5 of 5 runs where the edit registered saved "cat" (a sixth lost the
  edit before Undo). That probe calls `find_button`, which can itself rewrite the label, so it was repeated without.
- Real clicks only (`e2e/editor-undo.spec.js`): fix off, Basic "Undo of a label changed" and the new "stays undone
  after going back into its field" both red, 2 runs of 2. Fix on, all 8 tests pass, 2 runs of 2.
- Why the first probe's Basic runs passed on develop's code is not known.
- **Separate, not fixed here:** shortly after edit mode opens, `board.buttons` is sometimes replaced by a new array with
  the saved labels, which drops the edit from it (seen in several runs, from the event log; what replaces it was not
  traced). It may be why an edit in the first moment is sometimes lost.

## Adversarial review and retest (2026-12-10, on merge fe75d7d1a)

- Retest: browser 8 of 8; the unit group above 161 pass, 1 skip, 0 fail; `lint:js:ci` new=0.
- Review verdict: ship, nothing to fix before merge. Its findings, checked against the code but not run:
  - **Translated boards (follow-up, same on develop).** `translated_buttons` puts the stored translation's label over
    `board.buttons` even in the board's own language (`models/board.js:568`), and translating stores that label
    (`app/models/board.rb:2762`). So an Undo or Redo can still drop label edits there.
  - **Button Settings (follow-up, same on develop).** Its fields change the live button before `change_button` takes the
    undo copy (`components/button-settings.js:319-334`), and closing adds a step (`:1615`), so Undo there is uneven.
    The specs cover only the tile's label field.
  - **Undo past a mid-edit reload (left as is, very unlikely).** If another change to the board reloads it mid-edit,
    Undo to an earlier step now also brings back the older labels, where develop kept the newer ones. Redo recovers it.
- Why Basic relabels after Undo: `change_button` marks the edited button `user_modified`, which stops `find_button`
  relabelling it; the undo copy does not carry that mark.
- **Retest with #1470 (board cache) merged in (9005dff0d):** browser 8 of 8; the unit group widened to the board cache
  and old-copy tests, 323 pass, 1 skip, 0 fail; `lint:js:ci` new=0.
