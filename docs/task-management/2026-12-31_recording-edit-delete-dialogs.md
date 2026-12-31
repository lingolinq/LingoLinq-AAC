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
- 2026-12-31: cause CONFIRMED in Chromium on an unmodified production build with a stubbed server. After a click on either
  button: 0 dialogs in the page, `modal.is_open()` true, `body.modal-open` set. Escape changes none of the three.
- Harness note: use a production build. The development build fails to load the recordings route under the stub.

## Plan (approved by Traci 2026-12-31, including the test edit and the `.eslint-todo` line)

1. `components/edit-sound.{js,hbs}` and `components/confirm-delete-sound.{js,hbs}`, both registrations, old files removed.
2. Edit works on a copy of the two fields, written to the recording on save and undone if the save fails.
3. Delete is undone if the save fails. Both show their errors and allow another try.
4. While a save or delete runs, the dialog cannot be closed (as `enable-ai-features` does), and a finish after the dialog
   is gone never closes another one.
5. The page handles a cancelled dialog without an unhandled error.
6. Text: the "no longe work" typo in the template and en.json, and the two placeholders.
7. `controls-have-names-test.js`: two imports become component names, and the selector also accepts `la-modal-close`.
   `.eslint-todo`: remove the one entry for the deleted controller.

## Adversarial review of the plan (before any code)

Verdict: sound with changes. Each finding was checked in the code before it was accepted.

1. Escape would still close a dialog that is saving: `is_closeable` (`utils/modal.js`) reads the attribute as the string
   "true", and a boolean writes it empty. Now `{{if saving "true"}}`.
2. A failed delete whose dialog is gone would leave the recording marked as deleted, so its next save deletes it. Now it is
   undone first, whether or not the dialog is there.
3. An offline delete resolves, and the next sync can drop it without telling the server (sync path read, not run). Both
   dialogs now refuse offline and say why.
4. Loading the list again emptied it and lost the focus. An edit now loads nothing; a delete takes out its one row and moves
   the focus to the page title.
5. Handlers set in `didInsertElement` never reach `ModalDialog`. They are passed from the template.
6. A delete whose answer is lost is sent twice, and the second gets 404. That now counts as deleted.
7. Own label for each field, `role="alert"` on errors, one request on double activation, no polling after a delete.

## Results so far

- Controller tests: 4 of 4 fail on the old code.
- First run of the dialog tests failed on the FIXED code too (the test never gave utils/modal a route), so its red result
  meant nothing. Test setup corrected and both runs repeated.
- Browser, fixed build: 9 of 10 scenarios right. The 404 one failed: the adapter rejects with `{fakeXHR: {status}}`, not
  Ember Data's `errors[0].status`, which the test had invented. Component and test now use the real shape.

## Adversarial review of the code (at 521c8afcf)

Verdict: ready to open, nothing to fix before merge. Checked and acted on:

- Main button cut off at 360px in French and German: both footers now wrap; the audio player no longer widens the dialog at
  320px. Measured in a browser with both languages' labels at 320 and 360px.
- Deleting while a list of several pages is still loading hid a different recording (pages are asked for by position). The
  list now starts again in that case, which also replaced the `isDeleted` filter first written for it.
- Focus after a delete had no test. Added. The fixed 50 ms wait in the dialog tests is gone.
- Clearing a transcription looks saved but the server keeps the old text: follow-up, below.

## Final results

- 25 new tests pass; existing: controls-have-names 34, recordings load 5, transcription status 4.
- On the old code, all 18 dialog tests and all 4 controller tests written by then failed.
- Broken on purpose, one guard at a time: escape during a save, undo order (both dialogs), offline refusal (both), double
  activation (both), late success, focus move. Each was caught by its test.
- Browser, production build, stubbed server: 12 scenarios right on the fix; none of the first 10 got a dialog on the old build.
- Not run: a real server (dev check after merge), a screen reader, and the installed apps.

## Follow-ups (not in this PR)

- An emptied transcription is ignored by the server (`button_sound.rb:348`).
- `enable-ai-features` and `confirm-home-board-copy` pass a boolean to `@uncloseable`, so Escape closes them mid-save.
  `enable-ai-features` also skips its undo when it is already gone.
- A deletion made offline may be dropped at the next sync (`services/persistence.js`, `sync_changed`); read, not run.
- Three new English strings to translate (issue #1525).
- Other dialogs opened without a registration: see the handoff list in the PR body.
