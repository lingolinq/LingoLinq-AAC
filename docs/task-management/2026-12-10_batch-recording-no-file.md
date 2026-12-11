# Batch Recording: a phrase whose recording has no file cannot be recorded (2026-12-10)

Section 2 of #1492. Section 1 (editor undo) is PR #1488, not this branch. Branch
`traci/fix/batch-recording-no-file` from develop 090aab85f.

Learnings consulted: `learnings-archive/2026-12.md` "Batch Recording review fixes (PR #1384)" and
`learnings-archive/2026-11.md` on Batch Recording's dropped callbacks.

## Reproduction (12-06, Playwright, local stack, develop e27024957)

A user's saved recordings included some that never uploaded (pending, no url), with the transcriptions "ball" and
"cat". Batch Recording showed "There was an unexpected error getting ready to record audio" for those two phrases,
with only Next Phrase. The phrase with a playable match ("apple") and the one with no match ("dog") worked.

## Fact sheet

- **(a) Where it is read.** `audio-recorder.hbs` shows the recorder when `sound_recording.ready`, else `sound.url`,
  else `errored`, else `unloaded`, else the error text. `audio-recorder.js` `check_status` starts the recorder only
  when there is no `sound` at all. So a sound without a url gets neither. CONFIRMED.
- **(b) What sets a phrase's sound to a record without a url.** CONFIRMED by reading `batch-recording.js`:
  1. `align_repository`, by tag, exact transcription or close transcription. It checks no url. (Reproduced.)
  2. `select_phrase`, which loads the button's own sound (`findRecord`) and assigns whatever arrives.
  3. `align_repository`'s custom phrases (a recording tagged to the category).
- **(c) "No url" means nothing to play.** `lib/json_api/sound.rb` sends `best_url`, or the stored data when the record
  has no url. CONFIRMED.
- **Hazard.** `check_status` calls `audio_not_ready`, which rejects the phrase's sound; a reject with no suggestion
  pending is Clear Sound, which removes the sound from the button (`is_clear_sound`, `clear_button_sound`). Starting
  the recorder from there for a url-less sound would change the button just by opening the phrase. CONFIRMED.
- **Neighbouring defect on the same line.** `select_phrase` writes the loaded sound to `this.phrase`, which may be
  another phrase by then. Assigning null there would blank the wrong phrase, so the fix must name its phrase.

## Proposal

- **A (chosen). Batch Recording never gives the recorder a recording with no file.** `align_repository` matches only
  recordings with a url; `select_phrase` puts a loaded sound without a url down as no sound, on the phrase it was
  loaded for. The recorder then starts through its normal no-sound path, and the button keeps its sound until a new
  recording replaces it.
- **B. Make the recorder treat a url-less sound as none.** One place, but runs into the hazard above. Rejected.
- **C. Show a button under the error text.** New text in 13 languages for a state the person need not see. Rejected.

Risk: a custom phrase whose recording has no file loses that recording as a match. It keeps its row: the custom loop
still reads every recording, with no sound attached. A recording still uploading in another tab is not suggested until
Batch Recording is reopened; recording again is harmless.

Not changed: "error loading the recorded audio" (the record itself failed to load) still offers no recorder.

Mutations that must turn the tests red: match every recording again; assign the url-less loaded sound; write the
loaded sound to the current phrase.
