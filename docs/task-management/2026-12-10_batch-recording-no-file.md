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

## Result

- **Fix:** `batch-recording.js` only (`has_file`), line-neutral above its baselined lint rows.
- **Red first:** six new tests in `tests/integration/batch-recording-attach-test.js` failed on develop's code, the nine
  existing ones passed. With the fix: 15 of 15.
- **Related groups:** `--filter "/batch-recording|batch recording|audio-recorder|board-actions|soundGrabber|pending
  media|save after media|editManager/i"`: 235 tests, 234 pass, 1 skip (existing), 0 fail.
- **Mutations:** matching every recording, dropping the custom row's flag and writing to the current phrase (one
  build) turned exactly the five tests for those red; assigning the url-less loaded sound turned exactly its test red.
- **Lint:** `lint:js:ci` new=0.
- **Browser (Playwright, local stack, Modern edit mode, fake microphone):** "ball" and "cat", which showed the error
  on develop, offer Start Recording; "apple" still offers its playable match. Opening phrases wrote nothing to the
  board. A new recording for "ball" was saved and landed on its button in the editor. The bucket upload and its
  confirmation were answered by the test (no S3 locally). The probe is not committed.
- **Not run:** Basic view (same component), the full Ember suite (CI runs it).

## Adversarial review before the push (2026-12-10)

Verdict on a8ad79c60: ship, no Critical or High. Each finding was checked in the code:

1. Medium, same dead end: after a failed upload the record keeps a local `data:` url for the session
   (`content-grabbers.js` `save_record`), so `has_file` passed it. Fixed: a `data:` url on a pending record is no file.
   Red first.
2. Medium, a side effect of this fix: Next Phrase from a newly recordable phrase left the recorder up over the next
   phrase's own recording (`audio-recorder.hbs` shows a ready recorder first). Develop did this after any unrecorded
   phrase. Fixed in `audio-recorder.js` `hide_idle_recorder`; a recorder still recording stays up. Red first.
3. Medium, already on develop since #1384, a separate cause: recording a phrase with no button (Message Bank, typed
   phrases) saved, then said it failed. Left out at first; Traci asked on 12-10 to fix it here if real. It is: both
   new tests failed on this branch, with the error shown twice per recording. #1384 dropped `save_to_button`'s
   `button_id`/`board_id` check; restored.
4. Low: no test for a sound that fails to load after moving on. Added.

After these: 20 of 20 in the test file; the related groups 240 tests, 239 pass, 1 skip (existing), 0 fail; lint new=0.
Mutations: letting Next hide a recorder that is recording, and marking the current phrase on a failed load, each
turned exactly its test red.

Browser, re-run on the final code (same setup): from "cat" (no file), Next Phrase shows "dog"'s own recording; a
typed phrase is recorded with no error; nothing is written to the board behind the editor. Item 1 (a just-failed
upload) and the Message Bank page have automated tests only.

## An added phrase was not listed (added 2026-12-10, Traci asked for it in this PR)

"Add another phrase" pushed onto the category's plain list, which the template does not see change, so the phrase
only appeared after leaving the list and coming back. `add_phrase` now sets a new list. Test first: "a phrase the
person adds is listed at once and can be recorded", red before the change.

## Added phrases lost or listed twice (2026-12-11, Traci asked: fix here if real)

Two suspicions from the review of the previous change, both already on develop. Tested before any change; all four
tests failed, so both are real:

- **Lost:** when the saved recordings load or reload, `align_repository` clears `pending_sound` on every phrase, and
  `count_totals` drops a custom phrase with neither that nor a sound. An added phrase is now marked `typed` and keeps
  the flag. Test: "an added phrase stays listed when the saved recordings load after it" (0 rows, expected 1).
- **Listed more than once:** `align_repository` observes three values, runs once per change, and added a row for each
  tagged recording every time. `lists_recording` skips one already shown. Tests: 3 rows on a board linked to two
  others, 2 in the Message Bank, 2 for a phrase added and recorded before the saved recordings loaded; expected 1.

Green: 27 of 27 in the file; related groups 253 tests, 252 pass, 1 skip (existing), 0 fail.

Browser (Playwright, local stack, on the fixed code): on a board in Modern edit mode with the saved recordings held
back, an added phrase was listed, stayed after they loaded, and opened to Start Recording. In the Message Bank, an
added phrase was recorded with no error and was listed once on reopening.

Adversarial review of this change (63c57e1fa): ship. It ran develop's and this branch's component side by side in Node
and confirmed both bugs on develop; nothing broken. Two Low findings, both already on develop, not fixed here:
re-recording an added phrase drops it from the list, and changing "Recording For" keeps showing the first person's
recordings (drafts in the PR description).
