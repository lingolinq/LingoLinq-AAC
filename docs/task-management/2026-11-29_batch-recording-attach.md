# Batch Recording on a board never attaches the recording to its button (2026-11-29)

Found while checking a gap #1354 left open ("board Save does not wait for batch recording"). The gap is moot:
the recording never reaches the button at all. Traci decided 2026-11-29: attach through the editor while the
board is open in edit mode (Save waits for it), and straight to the button otherwise.

## Fact sheet (read on origin/develop at the branch point)

- **Where it opens:** Board Actions (`components/board-actions.js:156-167`) on Modern's edit panel, and Basic through
  `controllers/application.js`. It is a modal over the board, often in edit mode. CONFIRMED.
- **What it lists:** in board mode, every labelled button of the board and the boards linked from it
  (`batch-recording.js:83-102`, `redepth`), each phrase carrying `board_id` and `button_id`. CONFIRMED.
- **Why nothing attaches:** the phrase branch of `batch-recording.hbs:35-38` passes the recorder no callbacks (its
  comment says the old string names were dead). The recorder only calls `audio_ready` when given a function
  (`audio-recorder.js:91-98`), so `audio_ready` (`batch-recording.js:361-370`) and with it `save_to_button`
  (`:255-275`) never run. The single-recording branch of the same template (`:24`) does pass them. CONFIRMED.
- **The upload:** the sound grabber in recorder mode (`setup(null, recorder)`) raises the recorder's
  `model.pending_sound` when the upload starts (`services/content-grabbers.js:2767-2768`); on success it sets
  `model.sound` (which runs `audio_selected` and `audio_ready` synchronously) and then lowers the flag
  (`:2856-2861`); on failure it lowers the flag (`:2875`). It applies nothing if the recorder is gone. CONFIRMED.
- **Why the direct save is wrong while editing:** `save_to_button` PUTs the button's `sound_id` to the server; the
  open editor's copy of the board does not have it, so the next board Save would overwrite it (ASSUMED from
  `process_for_saving` building the board from `ordered_buttons`; not run).
- **Edit mode:** Basic keeps it on `appState.edit_mode`, Modern on its board controller (`edit_mode`); both set
  `editManager.controller`. CONFIRMED.
- **Side bug:** after the modal closes, `board-actions.js:162` calls `.reload()` on its options object, not the
  board, so the refresh after direct saves never ran. CONFIRMED by reading.

## Change

- Template: the phrase branch passes `decide_on_recording`, `select_phrase`, `audio_ready`, `audio_not_ready`, like
  the single branch, plus `upload_started` and `upload_ended`.
- Recorder: reports when its upload starts and ends (`model.pending_sound`).
- Batch Recording: a recording for a button of the board open in edit mode takes a `pending_media` token while it
  uploads (board Save waits) and lands through `editManager.change_button`; any other phrase uses the existing
  direct save. A recording still uploading when the modal closes ends its wait (`superseded`) so Save never hangs.
- Board Actions: reloads the board (not the options object) after the modal closes, and only outside edit mode
  (a reload in edit mode would drop unsaved edits).
- License saves (the other #1354 gap): assessed harmless, a code note only (see below).

## Test

Red first: `tests/integration/batch-recording-attach-test.js` renders the real modal, opens a board phrase and
drives the recorder the way the sound grabber does.

## Result

- **Red first:** the three tests failed on develop's app files for the right reasons ("one save to the board": 0,
  expected 1; "board Save waits while it uploads": false). The first red run was invalid: its stubs were set on the
  `utils/persistence` and `utils/content_grabbers` proxies, which the leak check rejected; the tests now stub the
  real services (`persistenceTarget()`, `contentGrabbersTarget()` in `tests/helpers/service-stub.js`) and were
  re-run red on develop's files before green.
- **Green:** `--filter "/batch-recording|batch recording|audio-recorder|board-actions|soundGrabber/i"` 47 of 47;
  `--filter "/pending media|pending image|save after media|save-waiting|Save waits for uploads|soundGrabber|
  pictureGrabber|editManager|contentGrabbers|batch-recording|board-actions/i"` 343 tests, 340 pass, 3 skip
  (existing), 0 fail.
- **Lint:** `lint:js:ci` new=2, both `lingolinq/no-orphaned-action` for `upload_started` / `upload_ended`. False
  positives in a worktree: the rule scans `path.resolve(__dirname, '..', '..', 'app')`
  (`eslint-plugin-lingolinq/rules/no-orphaned-action.js:41`), and the worktree's `node_modules` links to the main
  checkout, whose template does not yet reference them; this branch's `batch-recording.hbs` does. CI checks the
  branch itself. `lint:hbs` clean. `batch-recording.js`, `audio-recorder.js` and the template keep every
  baseline row anchored (new code sits below the last row).
- **Not covered:** closing the modal while a recording still uploads drops that recording (as before); the wait ends
  as `superseded` so Save never hangs. Not run: a browser recording (needs a microphone; the test drives the
  recorder the way the sound grabber does); the full Ember suite (CI runs it).

## Codex review (2026-11-30): reload before the save landed

Codex (P2, `board-actions.js`): outside edit mode, closing the modal right after a recording appears could reload the
board while `save_to_button` was still saving the new `sound_id`, so the page kept showing no recording. Valid.
Fix: `save_to_button` keeps its save on the modal's options (`track_button_save`, line-neutral wrap in
`batch-recording.js`), and Board Actions waits for them (`RSVP.allSettled`) before it reloads.
Tests first: the attach test now checks the save is kept on the options; a new
`tests/unit/components/board-actions-batch-recording-test.js` checks there is no reload while a save runs and one
after it settles. Both red on the previous commit, green with the fix. The targeted groups: 344 tests, 341 pass,
3 skip (existing), 0 fail. Lint: the same two worktree false positives as before.
