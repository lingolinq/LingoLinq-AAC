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

Basic does not reproduce on develop b58bf1c12 with this flow. The handoff saw Basic fail on 0609e8912 with a flow
whose exact steps were not kept; not chased further.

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
- **Basic.** Basic's controller is `controllers/board/index.js`, which has no such observer; the stale
  `board.buttons` is still there but nothing copies it back during edit in this flow. CONFIRMED for the flow above.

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
undo step (small next to the `Button` copies already kept). Unresolved: none known.

Tests: the Playwright spec (Modern "dogx" and cleared, Basic both as guards), red now; a unit test in
`tests/utils/edit_manager-test.js` that undo and redo restore `board.buttons`. Mutation that must make them fail:
drop the `board.buttons` restore from `undo`.
