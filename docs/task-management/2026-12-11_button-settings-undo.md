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
undone with the visit; Redo brings it back. `clear_history` (switching boards; entering edit mode too, in Basic) ends the visit.

Mutation that must fail the tests: never start the visit.

## First review, and what it led to

An adversarial review of `0c2d2969b` found nothing blocking. Fixed from it: a visit's undo step now covers only the
dialog's own button (a picture arriving on another button meanwhile was taken away too), and the dialog's two hooks have
tests. It also named two older bugs in Undo. Traci asked for both to be checked and, if real, fixed here. A second
adversarial pass tried to disprove them; both are real, and share a cause with four more: **the copies undo and redo put
back leave out things Save reads.**

| Bug | Before (browser unless noted) |
|---|---|
| "Hide Until Level" on button 3, then edit button 1 and Undo | button 3's level lost; Redo does not restore it (both views) |
| Values edited in place (video start time, level rules) | Undo does not reverse them (read in code; unit test) |
| Level paint, then Undo, Save (Modern) | every button saved hidden, also when all had `hidden: false` stored |
| Level preview, then Save, no Undo (Modern) | every button with no stored `hidden` saved hidden |
| Translated board: edit button 4, edit button 1, Undo | both labels lost (both views) |
| Language tab: type a Spanish word, edit button 1, Undo | the Spanish word lost (both views) |

Controls: the language edit saves without Undo; the level paint without Undo hides nothing when `hidden: false` is stored.

Fixes: `edit_snapshots.js` `complete_copy` (called by `clone_state`) carries the missing values, takes the real `hidden`
from under a level preview, and copies nested values; `redraw_level_preview` draws the preview again after undo and redo;
`apply_preview_level` keeps `hidden` as true or false, never undefined; Modern does not relabel from the stored words while
editing.

Verified: browser 20 of 20 (`--project=editor-undo`) plus the four translated-board probes, which are not in the repo.

Not fixed: opening Button Settings marks a button as having no levels, so painting a level on it afterwards is dropped at
Save (read in code by the reviewer, not run).

The edit lost right after opening edit mode (from #1488) was also measured: 28 of 28 edits saved, with server answers up to
8 s late. Only a script typing the instant the field appears loses one. Left alone.

## Last review (2026-12-11, 811693c1c)

Adversarial review: ship, nothing blocking. Unit group after it: 589 pass, 1 skip, 0 fail. Two new Low findings left as
they are, both very unlikely: Undo back past a language switch made without leaving the board (Modern), and Undo showing
a hidden button that also has a painted level (Basic). Read in code, the same on develop, not fixed: Modern keeps the undo
history across leaving and entering edit, so Undo can bring back discarded edits; and reopening Button Settings before
Save resets an unsaved word on the Language tab.
