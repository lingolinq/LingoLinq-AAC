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

- Red first: 4 of 6 new tests failed on develop; the other two guard what must not change.
- `switch_recordings`, `relist`, and a check in `load_recordings` that the recordings are still for the same person.
