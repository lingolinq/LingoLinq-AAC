# Batch Recording: switching "Recording For", and re-recording an added phrase (2026-12-11)

The two bugs #1521 left as drafts. Traci asked on 12-11 to check their likelihood and fix them if real. Branch
`traci/fix/batch-recording-person-switch` from develop 6b60215e9.

Learnings consulted: `learnings-archive/2026-12.md` (Batch Recording, #1384 and #1521).

## Likelihood

- **"Recording For" keeps the first person's recordings: likely for a supporter.** The dropdown shows for anyone with
  communicators, and switching person is all it does. Record for A, switch to B: A's phrases look recorded for B.
- **Re-recording an added phrase drops it: moderate.** Clear Sound is the only way to re-record one.

## Fact sheet (`app/frontend/app/components/batch-recording.js`)

- **(a) Read.** The list's checkmark and the recorder both read `phrase.sound`. CONFIRMED (`batch-recording.hbs`).
- **(b) Writers of `phrase.sound`.** The button's own sound (`didInsertElement`), which belongs to the board and not to
  a person; a saved recording by tag or words (`align_repository`); a recording just made (`audio_ready`); custom rows.
  All but the first belong to the person. `align_repository` clears only suggestions (`pending_sound`). CONFIRMED.
- **(c) On a switch** `update_user` changes `model.user` and reloads recordings; nothing clears the phrases. A slow
  load for the first person that finishes after the switch also replaces the second person's. CONFIRMED.
- **Re-recording.** Clear Sound empties the phrase, so `count_totals` drops its row. Accepting a new recording sets
  the sound on the phrase object, which is no longer in the list. CONFIRMED.

## Proposal

- **Switch (chosen):** on a switch, take the person's recordings off every phrase before the new ones load: a phrase
  goes back to its button's sound if it has one, a row made from a recording goes, an added phrase not yet recorded
  stays. A late load for another person is ignored. Alternative: rebuild the whole list; rejected, it loses added
  phrases and reloads the board.
- **Re-record (chosen):** accepting a recording puts its phrase back if it is missing. Alternative: Clear Sound keeps
  the row; rejected, it is the only way to remove an added phrase.

## Result

- **Red first:** 4 of the first 6 tests failed on develop; the other two guard what must not change.
- **Fix:** `switch_recordings`, `relist`, and a check in `load_recordings` that the recordings are still for the same
  person.

## Adversarial review (c36e0701f) and a worse form of the same bug

Ship. It rated the switch bug **occasional** (Message Bank Phrases) and **rare** on a board, where a recording is on
the shared button anyway; so "likely" above was too strong. The re-record bug: occasional, low harm. Its findings:

1. High, on develop: opened from a communicator's Recordings page, the dialog turns into the supporter's. The dropdown
   renders before `for_user_id` is set, and with nothing selected it reports "me" (`user-select.js`). **Fixed**:
   `starting_person`, set in `init`.
2. Medium, on develop: Record Message never told the recorder who it is for. **Fixed**: `@user_id` in the template.
3. Low, new here: switching with a phrase open could leave a recorder over the new person's recording. **Fixed**: a
   switch goes back to the list, unless a recording is uploading.
4. Low, rare, on develop: switching during an upload shows the recording under the new person until reopened (it is
   saved to the right account). **Not fixed**: rare.

Tests for 1 to 3 failed before those fixes.

## Second adversarial review (dc1a363cd)

Ship with conditions; no path found that saves a recording to the wrong account (the server requires `supervise` on
the account for a new recording, `sounds_controller.rb` create, and `edit` on its owner to tag it, `update`).

1. Medium, new: a view-only supporter on a communicator's page would now record into an account they cannot tag
   recordings in, and see an error after each save. **Fixed**: when the person's permissions are loaded and say no
   edit, the dialog is the signed-in person's own, as on develop. A first version applied this when permissions were
   missing too and broke 29 existing tests, whose people carry no permissions; narrowed, not the tests.
2. Low, new: "- Select -" while recording for someone not in the dropdown (an org manager on a non-supervisee's page).
   Not fixed: no wrong-account write; follow-up.
3. Low: switching during an upload can show the recording under the new person (rare). Not fixed; the guard that keeps
   the phrase open now has a test.
4. Already on develop, not run: an org manager who picks an org user missing from the store gets stuck. Not fixed.

**Browser (Playwright, local stack, a supporter with two communicators), the same steps on both:**

| Step | develop | this branch |
|---|---|---|
| Message Bank from Ann's page: dropdown | "- Select -" | Ann |
| Phrase recorded there, then Ben / me selected | ticked for everyone | ticked for Ann only |
| Whose account the two recordings are in | the supporter's, both | Ann's, both |
| From the supporter's own page: dropdown | "- Select -" | me |

**Tests:** 39 of 39 in the file; related groups 265 tests, 264 pass, 1 skip (existing), 0 fail. Mutations (dropping the
late-load check, the button's-sound rule, the starting person, the view-only fallback, or the upload guard) turned
exactly their own tests red.

Browser, final code: a view-only supporter on Ben's page sees "me", records into their own account, no error; from
Ann's page (edit access) the dialog says Ann and the recording is in Ann's account.

## PR reviews (#1529, at 16dd1f1eb)

- **Senior-dev `/review-pr`:** `REVIEWED=PR lingolinq/LingoLinq-AAC#1529 at 16dd1f1ebbdace199c2284e28bd9c105c7000970`.
  Approve with comments, no Critical, High or Medium. Low: the view-only test's `asked` was never asserted. **Fixed**:
  it now checks that the person's own recordings load; removing `model.recordings = null` turns it red.
- **Adversarial pass:** ship. Low, new in this PR: on your own Recordings page after a cold load, "Recording For" could
  read "- Select -", because `starting_person` compared `id` and the signed-in user's record id can be `self`. **Fixed**:
  compared by `global_id`, as `models/user.js` asks. Test first ("on your own page, Recording For says me whichever id
  your records have"), red before.
- After both: 40 of 40 in the file; related groups 266 tests, 265 pass, 1 skip (existing), 0 fail.
