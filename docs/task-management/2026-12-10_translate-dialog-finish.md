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
- The end-of-translation refresh now really runs, and it rebuilds the grid from the server, so it is skipped when the
  board is being edited and has unsaved edits.

Not changed: `controllers/button-set.js` and `controllers/translation-select.js` have the same line; they are the
orphaned pre-component twins.

## Tests

`app/frontend/tests/integration/translate-dialog-finish-test.js`.
