# Usage-log device addresses, silent buttons, translation placeholders (2026-12-04 to 2026-12-10)

Branch `traci/fix/device-addresses-in-logs`. Started as the #1422 follow-up on device addresses. On 2026-12-10 a
review of what was really needed shrank that part, and Traci asked for two more fixes in the same PR: the speech
stall (#1422 follow-up) and the translation placeholders (#1316).

Learnings consulted: `learnings-archive/2026-11.md`, "A button press object is the usage-log entry" and "The UI
translate task loses placeholders". `LEARNINGS.md` has no matching entry.

## A. Usage log

- On a browser with no file storage (Safari, Firefox), after a sync, `utils/utterance.js` `add_button` puts the saved
  picture itself (a `data:` URI) in each sentence entry. CONFIRMED (`models/image.js` `best_url`).
- `stashes.log_event` logs the entries as they are and `push_log` uploads them. `models/log.js` `cleanup` strips `data:`
  pictures from button presses, not from sentences. So each spoken sentence uploads its pictures. CONFIRMED by reading.
- Fix: `log_event` (both copies: `services/stashes.js` is live, `utils/_stashes.js` is the fallback) logs copies with
  device addresses mapped to the online address or left out (`utils/device_address.js`). The originals are unchanged:
  the sentence box draws from them.
- CORRECTED: an earlier version of this log said a press object usually carries a device picture.
  `controllers/application.js` overwrites it with the remote address on ordinary taps, so that is rare.

Dropped on 2026-12-10, as fixing little a person would notice: cleaning shared sentences (and the code that undid its
own loss of Safari pictures), shares queued offline, live updates (they send only ids) and the `image_failed` event.

## B. Silent buttons

- Where: `utils/speecher.js` `speak_text` drops text equal to what was spoken less than 1 s ago. `next_speak`, which
  plays a sentence's queue, calls it too. CONFIRMED.
- What breaks: the dropped call never ends, so the queue never advances and `speaking_from_collection` stays set; the
  next check then drops every button tap. Trigger: tap a short word, then press the sentence bar within a second.
- Candidates: (1) skip the check for any call with a collection id, as `speak_audio` does. Rejected: hold-to-speak and
  Test Voice call `speak_text` directly with an id, so a doubled event would speak twice. (2) Chosen: `next_speak`
  marks its own call `from_queue`, and only that call skips the check.
- Same symptom, found in review: a sentence ending on a button with a blank label never clears
  `speaking_from_collection`. `next_speak` now clears it when the queue is empty and nothing is speaking.

## C. Translation placeholders (#1316)

- `WordData.translate_locale_batch` swaps each placeholder for a marker before translating. Translators change the
  markers, and the swap back matched only the exact form. It also swapped only the first `%app_name%` in a string, so
  the second came back as `% app_name%`.
- Fix: swap back loosely, and save only when the translation has exactly the English placeholders; otherwise the string
  stays `***` (English shows). The edit is line-neutral because audit records cite lines of `word_data.rb`.
- The check also covers ` || `, which separates the forms of a counted string. The app's name may repeat.
- Repaired strings in 9 locales: 12 with a lost or doubled placeholder, the rest showing a raw `% app_name%` (or the
  full-width form in Chinese).

## D. Counted strings

- #1518 reached develop first with the same fix for "3 boards" in other languages (`i18n.count_form`). On merging, its
  code and its spelling of the repaired strings were kept, and this branch's test of the same thing was dropped.
- Still from this branch: a sentence that says `%{count}` itself was counted again ("50 Showing the first 50
  matches.s", in English too). `t` now leaves such a sentence alone, `i18n_generator.rb` no longer makes three forms of
  one, and the two such keys are repaired in every language.

## Progress

- Red: the two new speech tests fail on develop's `speecher.js`; 11 of 13 `translate_locale_batch` examples fail on
  develop's `word_data.rb`.
- Green after merging develop's app code: 314 passed, 0 failed, 8 skipped (existing) under
  `--filter "/device_address|stashes|speecher|utterance|scanner/"`; 143 RSpec examples, 0 failures; lint gate new=0.
- Falsification: with develop's `speecher.js`, the three new speech tests fail.
- Red-team review of the final code: no Critical or High; its findings are fixed or listed above.
- Part D: 191 passed, 0 failed, 5 skipped (existing) under `--filter "/i18n|device_address|stashes|speecher/"`; both
  new tests fail with develop's `i18n.js`. Locale specs: 156 examples, 0 failures.
- The local lint gate shows one `no-orphaned-action` in develop's own `device-settings.js`. False: in a worktree that
  plugin reads the main checkout's templates, which do not have the button yet.
- After merging #1518: 194 passed, 0 failed, 5 skipped (existing) under `--filter "/i18n|speecher|stashes|device_address/"`;
  160 RSpec examples, 0 failures.
