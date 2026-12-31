# Edit and Delete on User Recordings open nothing

Branch `traci/fix/recording-edit-delete`, from develop 67f2262e7. Started 2026-12-31.

## Report

On a person's recordings page, the pencil and bin buttons (and the "edit" link beside a transcription) do nothing
visible.

## Facts

CONFIRMED by reading:

- `controllers/user/recordings.js:72, 80` open `edit-sound` and `confirm-delete-sound`.
- Neither name is registered in either of the two places a dialog needs: the `convertedModals` list in
  `components/modal-container.js:37`, and the branches in `components/modal-container.hbs`. Both dialogs are still an old
  controller plus template pair, which nothing draws.
- The page shows the buttons only with `permissions.edit`, and the server requires `edit` for both
  (`sounds_controller.rb:84, 97`).
- `edit-sound.hbs` shows its error on `this.error`; the controller sets `status.error`. A failed save would say nothing.
- Its fields write straight to the recording, so Cancel leaves unsaved text in the list.
- Delete calls `deleteRecord()` then `save()`, with nothing to undo it if the save fails.
- `modal.close(result)` closes whatever dialog is open, so a save that finishes after its dialog was closed must not call
  it (`learnings-archive/2026-12/2026-12-30_modal-close-argument-is-a-result.md`).
- Closing with Escape, or with `close(false)`, rejects the promise from `modal.open`. The page has no handler for that.
- The page reloads a new, untranscribed recording every 5 to 60 seconds (`models/sound.js`, `check_transcription`), also
  while its dialog is open.
- The server ignores a blank transcription (`button_sound.rb:348`), so clearing the field does not clear it.

## Constraint

`tests/integration/controls-have-names-test.js` imports both old templates by path. Moving them needs Traci's approval
first (Rule #0, item 14).

## Log

- 2026-12-31: no other session, worktree or open PR touches these files. Building the unmodified app for the browser check.
