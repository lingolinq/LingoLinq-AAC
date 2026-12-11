# Button Settings: Undo does not undo what was changed there (2026-12-11)

Found by the review of #1488 (`2026-12-06_editor-undo-save.md`); Traci asked for it to be fixed. Branch
`traci/fix/button-settings-undo` from develop. Learnings consulted: `learnings-archive/2026-12.md` "Undo must put back
every copy an edit writes", `learnings-archive/2026-11.md` "A delayed edit and undo/redo".

## Reproduction (Playwright, real typing and clicks, develop 31066e206)

Button 4 is "dog" with no color or speak text. Open Button Settings, make one change, close, Undo until it runs out, Save.

| Change | Modern saved | Basic saved | Should be |
|---|---|---|---|
| Color | the new color | the new color | no color |
| Hide this Button | hidden | hidden | not hidden |
| Speak text "woof" | "w" | "w" | none |
| Label "wolf" | "dog" | "w" | "dog" |

Speak text and label took two Undos, the first with no effect on them.

## Fact sheet

- **Where Undo's copy comes from.** `save_state` pushes `clone_state()`, a copy of `ordered_buttons` as it is at that
  moment (`utils/edit_manager.js:1267-1280`). `change_button` calls it before applying its options (`:1482`). CONFIRMED.
- **The dialog edits the live button.** `components/button-settings.js` sets `model` to the board's own button, and
  `set-field` writes straight to it. The observers (`labelChanged`, `vocalizationChanged` and the rest) call
  `change_button` after that, so the copy already holds the change. CONFIRMED.
- **Which edits make a step.** Label, speak, url, video, book and link options: one step for the first keystroke, later
  keystrokes merge into it. Color and Hide: none until `close` flushes speak text, sound and color through
  `change_button`, whose copy holds the new values. CONFIRMED (history lengths in the reproduction).
- **Who reads the history length.** `noUndo` decides whether leaving asks about unsaved changes
  (`controllers/user/board-detail.js` around `:4935`) and gates `components/translation-select.js:21`. So a step must
  not be delayed or dropped. CONFIRMED.

## Proposal

- **A (chosen). One undo step per visit to the dialog.** On open, take `clone_state()`. The first `save_state` while the
  dialog is open pushes that copy instead of a new one; later ones push nothing. On close, if nothing pushed but the
  buttons differ (Hide, then a dismissal that skips `close`), push it then. The step still appears at the first change,
  so `noUndo` behaves as before.
- **B. Pass each old value to `change_button` from each observer.** Rejected: many call sites, color and Hide have no
  observer, and it still leaves several steps per visit.

Risks: opening and closing with no change still makes a step that does nothing, as today (dropping it could hide an
unsaved change the comparison does not know about). An upload for another button that lands while the dialog is open is
undone with the visit; Redo brings it back. `clear_history` (entering edit mode, switching boards) ends the visit.

Mutation that must fail the tests: never start the visit.
