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
