# Translate dialog: what happens when the job ends (2026-12-10)

Branch `traci/fix/translate-dialog-finish`. Read first: LEARNINGS.md and learnings-archive, keywords modal.close, Escape,
set on destroyed object, translate.

## Found (each reproduced with the real dialogs and modal service; server replies stubbed)

1. `button-set.js` and `translation-select.js` called `modal.close('flash')` to take down the "Applying Translations..."
   banner. `utils/modal.js` `close(success, outlet)` takes the value first, so this closed the DIALOG with the value
   `'flash'`. A finished translation never reported `{translated: true}`: Start Translation skipped its board reload, a
   copy with a language said "Translation was canceled", and a failed job closed the dialog without showing its error.
   Passing `'flash-message'` as the outlet there does not help: that close resolves the open dialog for any outlet but
   the highlights. `services/modal.js` `close(null, 'flash-message')` is the one that only clears the banner.
2. Closing the dialog while the job ran left `board_translate_in_progress` up (the destroyed check returned first), so
   "Translate Boards" in the board's options menu stayed blocked until a reload.
3. "Translate a Copy" closed whatever dialog was open when its copy dialog resolved. It resolves `{replaced: true}` when
   it hands over to the translate dialog, so that dialog closed before anything was translated. Production only: the
   development and test builds assert on `set()` on a destroyed component, which stopped the code before the close.

## Fixed

- The banner is closed through the modal service; the flag and banner are cleared before the destroyed check.
- "Translate a Copy" no longer closes anything: the copy dialog already replaced it.
- `done_translating` is given the board. Its caller is destroyed by then, and Ember returns undefined for a path read
  through a destroyed object (`this.get('model.board')`).
- The end-of-translation refresh now really runs, and it rebuilds the grid from the server. With unsaved edits in the
  editor a translation is refused up front ("Save or cancel your changes..."), and the refresh is skipped if edits are
  made while the job runs. The check reads the undo history and pending recolor, not `edit_session_has_changes`: that
  one counts an earlier translation as the user's edit, which would ignore the second switch in an edit session.
- A finished job closes the dialog with `utils/modal.close`, not the service's: the service leaves
  `modal._component_based_template` set, `modal.is_open()` stays true, and switch scanning and keyboard typing stay off.

Not changed: `controllers/button-set.js` and `controllers/translation-select.js` have the same line; they are the
orphaned pre-component twins.

## Tests

`app/frontend/tests/integration/translate-dialog-finish-test.js`.

## Seen, not changed here

- Other boards of a translated set can open from the board cache in the old language for a few minutes
  (`utils/board_detail_cache.js`). Board cache work: PR #1470.
- A dialog closed while its job runs: the job's result is not shown (develop does the same).
- "Edit a Copy" with a language ends on the original board (develop does the same).
