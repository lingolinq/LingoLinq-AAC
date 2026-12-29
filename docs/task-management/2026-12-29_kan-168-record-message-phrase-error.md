# KAN-168: Record Message logs "Property set failed: object in path phrase" after saving

**Reproduced** on dev, 2026-12-29, with a throwaway account: both of two recordings logged the error.

**Cause**

- Saving sets `model.sound` on the recorder (`services/content-grabbers.js`, `select_sound_preview`). Its observer runs
  `audio_selected` (`components/audio-recorder.js`), which calls `onSoundChange`.
- `components/batch-recording.hbs` passed `set-value this "phrase.sound"` in both branches. The `single` branch
  (Record Message) never has a phrase, so the write threw. The observer is synchronous, so the rest of the grabber's
  save handling was skipped too: `model.sound_id`, `clear_sound_work()` and lowering `model.pending_sound`.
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
