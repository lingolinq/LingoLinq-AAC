# KAN-168: Record Message logs "Property set failed: object in path phrase" after saving

**Reproduced** on dev, 2026-12-29, with a throwaway account: both of two recordings logged the error.

**Cause**

- Saving sets `model.sound` on the recorder (`services/content-grabbers.js`, `select_sound_preview`). Its observer runs
  `audio_selected` (`components/audio-recorder.js`), which calls `onSoundChange`.
- `components/batch-recording.hbs` passed `set-value this "phrase.sound"` in both branches. The `single` branch
  (Record Message) never has a phrase, so the write threw. The observer is synchronous, so the rest of the grabber's
  save handling was skipped too: `model.sound_id`, `clear_sound_work()`, lowering `model.pending_sound` and
  `sound.check_transcription()`. "Browse recordings" in the same dialog reaches the same write, so it raised it too.
- The dialog had already closed (`audio_ready`), so the person saw nothing wrong.

**Fix:** the `single` branch no longer passes `onSoundChange`. The phrase branch is unchanged.

**Considered and not done:** making `set-value` skip a missing parent. It is shared, and would hide real mistakes elsewhere.

**Test:** `tests/integration/batch-recording-attach-test.js`, "Record Message, which has no phrase, closes on save without
an error". It failed before the fix with the ticket's exact message.

**Checked**

- Related tests: batch-recording 41 of 41, recordings 8 of 8, sound 111 of 111.
- `speecher speak_audio - should not error unexpectedly on bad input` fails locally with and without this change.
- Local browser, simulated microphone, stubbed upload, two saves each: the error appeared on both saves before the fix and
  on neither after it. The dialog closed and the new row appeared every time.

**Effect of the restored steps:** `check_transcription()` now runs, on top of the check the sound model starts itself
(`models/sound.js`, `init`). A recording saved without a transcription is therefore polled by two timers instead of one
until its status is known. Recordings made in button settings already are; phrase recordings start none, because the
phrase text is filled in as their transcription (`components/audio-recorder.js`, `update_sound_preview`).

**Not tested:** "Browse recordings" in a browser. The new test stubs the close; the browser check covers the real one.
No repo test runs the restored steps; a reviewer's throwaway tests of the real save path did.
