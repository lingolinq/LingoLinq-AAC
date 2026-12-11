# Utterance modifiers silently dropped by a random id collision (2026-11-30)

## Problem

`utterance.modify_button` (app/frontend/app/utils/utterance.js) gives each modifier (`+letters`, `:plural`, `:complete`
and the other special actions) a random id, `Math.round(Math.random() * 9999)`, stored on the modifier itself. Its
duplicate guard then returns the word unchanged when the word already holds a modification with the same `button_id`
and `mod_id`. Two different modifiers without a `button_id` that draw the same random id therefore drop the second one:
"c" "+a" "+n" ":plural" gives "can" or "cas" instead of "cans".

Found as CI flakes of `utterance set_button_list - should properly handle + and : notations`:
- full-serial trial #1446 (run 46555046184, 2026-12-01): "can" instead of "cans" (`:plural` dropped);
- `traci/fix/batch-recording-attach` (run 46449056987, 2026-11-30, pool shard; a branch without #1420's changes):
  "cas" instead of "cans" (`+n` dropped).
Two of the 12 runs with a failed Ember job among the last 200 CI runs. The same test file already pins `mod_id` by hand
in two other tests (utterance-test.js:303, "so modify_button's duplicate-guard cannot collide").

User effect: an AAC user building a word from `+` letters and modifiers loses a modifier about once in several
thousand, with no error.

## Fact sheet (/fix-proposal)

- (a) Where read: `mod_id` is written at utterance.js:495 and read at :496 only (grep of app/frontend app and tests,
  and the Rails app, lib and spec). CONFIRMED.
- (b) Shapes: undefined (a fresh modifier); a number 0 to 9999 (written by the current code; persisted on devices in
  the stashed sentence `working_vocalization` and in synced sentences); explicit small numbers in tests (1, 2, 3).
  New ids are strings containing letters and dots; `==` never equates such a string with a number, so old and new ids
  cannot collide. CONFIRMED by reading.
- (c) Cross-file claims: the guard's purpose is to skip the SAME modifier applied again to a word that already holds it
  (the id is stored on the modifier object, so it survives recomputes and reloads); keeping a given id preserves that.
  The tests that pin `mod_id` keep working. CONFIRMED by reading set_button_list (utterance.js:160-200).

## Measurement (local diagnostic in #1420's worktree, not committed)

- Two modifiers with the same id: the second is skipped ("can").
- The real path with `Math.random` pinned: "ca" + "+n" + ":plural" stays "can".
- Unstubbed, 20,000 tries of "ca" + "+n" + ":plural": 3 left unchanged (about 1.5 in 10,000 per check).
- The utterance module run 5 times locally: 0 failures (a rare random failure, not an order or timing one).

## Candidates

- A (chosen): a collision-free id: base-36 time, a per-page counter and a short random part, as a string. Same
  modifier keeps its id, so the guard still works; two modifiers never share one on a device, and across devices only
  if time, counter and random part all match.
- B (rejected): compare the modifier objects (`m === addition`). Stored and synced sentences are JSON round-trips, so
  the same modifier is a different object after a reload and the guard would stop working there.
- C (rejected): a larger random range. Lowers the rate without removing it.

## Fix and verification

- Red test first: `tests/unit/utils/utterance-modifier-id-test.js` (Math.random pinned so a shared draw happens every
  time). On the unfixed code: "two modifiers that draw the same random number both apply" got "can"; "five letter
  modifiers in a row all apply" got "ba"; "a new modifier does not collide with a numeric id stored before this
  change" got "can"; the control "the same modifier applied again is still skipped" passed. That build is also the
  falsification (the old id code).
- Fix: `next_mod_id()` (end of utils/utterance.js): 'm' + base-36 time + '.' + per-page counter + '.' + 6 random
  base-36 characters. The line at modify_button changed in place (one line for one line) and the helper sits after the
  file's last line, so the 13 `.eslint-todo` rows for this file keep their line numbers: eslint findings for the file
  equal its baseline rows exactly.
- With the fix: the four new tests pass; the utterance, Button, button-list and sentence-bar modules plus the new file:
  209 tests, 205 passed, 4 skipped, 0 failed.
- Not covered: two devices generating the same id in the same millisecond with the same counter value and the same 6
  random characters (about 1 in 2 billion per pair); not tested.
