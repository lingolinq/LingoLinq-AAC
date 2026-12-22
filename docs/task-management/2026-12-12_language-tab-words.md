# Button Settings: words typed on the Language tab are lost before Save

Branch `traci/fix/language-tab-words`, from develop 1bb9a5edd. Follow-up 3 of #1527, split out of #1537 (Traci,
2026-12-12: its own PR, with `translations_hash` as the record). The first try is on the local branch
`traci/wip/language-tab-first-try`; its reviews are summarised under "History" below.

Learnings read first: nothing in LEARNINGS.md or learnings-archive/2026-12.md on this surface. Line-anchored
`.eslint-todo` rows (LEARNINGS.md:285) apply to `components/button-settings.js`.

## Reproduced (2026-12-12, local stack, both views, board translated to Spanish, button 4 "dog" / "perro")

| Steps | Saved es word |
|---|---|
| Language tab: type es "lobo", close, Save | "lobo" |
| The same, then reopen Button Settings before Save | "perro" (the field shows "perro" again) |
| Type es "lobo", then change the en word to "hound" on the same tab, Save | "perro" |

## Fact sheet

**(a) Where the words are read**
- CONFIRMED `utils/edit_manager.js:2372-2375`: Save stores the button's `translations` list.
- CONFIRMED `utils/button.js:739-775`: `update_translations` rebuilds that list's other languages from
  `translations_hash`. It runs whenever the hash, the label or the speech changes.

**(b) Every writer of the two copies**
- `translations_hash`:
  - CONFIRMED `components/button-settings.js:118`: set once per visit, from the board's saved words
    (`models/board.js:513`, a top-level copy whose per-language objects are shared with `board.translations`).
  - Undo and redo put back the copy each undo snapshot holds (`utils/edit_snapshots.js:45-64` deep-copies it). With this
    fix that copy is load-bearing, since the hash on the button wins at the next open.
  - The legacy `controllers/button-settings.js:35` has the same line; it has no template and does not render.
- `translations` (the list):
  - the rebuild above;
  - CONFIRMED `components/button-settings.hbs:1547,1553`: the label and speech inputs (`set-field locale ...`);
  - `:1565-1594`: the inflection boxes and the replacements box write `locale.inflections_hash` and
    `locale.rules_string`, which `_runClosing` turns into list `inflections` and `rules` (`button-settings.js:280-303`).
- Since 2017 (`7a56b82c8`) the inputs have written only the list, so a rebuild after typing (a reopen, or any label or
  speech change, including typing the en word: `utils/button.js:788`) overwrote the typed words with the hash's.

**(c) Cross-file claims**
- CONFIRMED `app/models/board.rb:2305-2309`: the server keeps no per-button list, so a freshly loaded button has no list
  of its own until the dialog builds one.
- CONFIRMED `utils/dialog_edit.js:19-27`: a visit counts as a change only when a `Button.attributes` value changed, and
  translations are not among them (`utils/button.js:900-904`). So a visit that only changes another language's word
  leaves no undo step, and leaving edit mode does not prompt (`controllers/user/board-detail.js:4935`).

## Proposal

Make `translations_hash` the record of the dialog's words, so every rebuild keeps them:
1. Each Language-tab input (label, speech) writes the word into the list entry and into the hash, through one handler
   (`utils/button_translations.js`), attached to the component on an existing line.
2. `_runClosing` also writes the inflections and rules it builds into the hash (existing lines).
3. Opening the dialog lays the button's own hash from earlier visits over the saved words, with new per-language objects,
   so the dialog never writes into `board.translations`, which Discard does not roll back.
4. (Dropped, see "As built".) A Language-tab change would mark the open visit as changed in `utils/dialog_edit.js`, so it
   gets an undo step and leaving edit mode asks first.

Alternative considered: make the list the record, with the rebuild leaving existing entries alone. Smaller, but it
changes `update_translations`, which every button runs, and the stand-in word for a language with no saved word follows
the label only because of that rebuild.

Known and left:
- A reopen keeps every word from the earlier visit's hash, so a board translation that finished meanwhile does not
  replace them on that button. This is rare, and a three-way merge would be needed.
- A word cleared to empty shows and saves the label, as an untranslated language does. That is the existing stand-in
  behaviour.

Tests: QUnit for the handler (both writes), reopen, a label change after typing, a stand-in following the label, an
inflection and a replacement surviving a reopen, and saved words never being written. Browser probes in both views, and
two Playwright tests in `e2e/editor-undo.spec.js` for the template wiring.

## History: the first try (not on this branch)

On `traci/wip/language-tab-first-try`:
- The first fix laid the button's list over the saved words at open. It froze the stand-in word.
- The second made the label and speech inputs write the hash. Its review (fifth on #1537) found that the inflection and
  replacement boxes still wrote only the list (F1), that no test covered the template wiring (F2), and that a
  Language-only visit left no undo step (F5).

## As built

- `utils/button_translations.js`:
  - `language_word_handler`: attached at `components/button-settings.js:99` as `languageWord`, and used by the label and
    speech inputs (`button-settings.hbs:1547,1553`).
  - `remember_word`: also called from `_runClosing` for the inflections and rules it builds (`button-settings.js:281,
    293,295,299`).
  - `translations_at_open`: used at `button-settings.js:118`.
- Every edit in `button-settings.js` and `button-settings.hbs` replaces one line with one line. The import is on line
  1740, not 1741, which #1537 also changes.
- Step 4 was dropped. In the browser, with the marker removed, a Language-only visit still made an undo step and leaving
  edit mode still asked. Every Button Settings visit already makes an undo step, even with no change (seen in #1537's
  probes too, a follow-up draft there; cause later traced to the closing `inflections: null` write and fixed together
  with keeping the Language-only step, see [button-settings undo visit](2026-12-13_button-settings-undo-visit.md)). So the loss the review described cannot happen today. It
  would appear if that extra step were fixed, so the two belong together.

## Results

Browser (local, both views, translated board):

| Case | Before | After |
|---|---|---|
| Type es "lobo", reopen, Save | "perro" | "lobo" (field and save) |
| Type es "lobo", change the en word to "hound", Save | "perro" | "lobo", label "hound" |
| Type an es inflection ("lobos", top), reopen, Save | gone (with the `_runClosing` hash write removed) | kept and saved: `inflections: [null, "lobos"]` |

QUnit, `tests/unit/components/button-settings-language-test.js` (6) and `tests/unit/utils/button-translations-test.js`
(5). Falsified in one build (the handler's hash write, line 118, the `_runClosing` inflection write, the open-time
copies): every test aimed at them failed. The one guard test (a stand-in follows the label) passed, as it should.

Regression check: the `editor-undo` browser project (20 tests on this branch) passes. The first run failed all 9
Basic tests: the language probes had left Spanish translations on the Basic test board, so its Save button read
"Save (en)", and the spec matches `/^\s*Save\s*$/`. With those translations cleared, all 9 passed. #1537 makes the e2e
seed clear translations. QUnit, filter `/language tab|button translations|button-settings|undo visit|editManager|board-detail/i`:
523 tests, 522 passed, 1 skipped.

## Adversarial review (1ac4f3bd8)

Verdict "ship with conditions", no Critical or High. Each finding re-checked:
1. Medium, nothing tested that the template uses the handler: CONFIRMED. Added two Playwright tests (`editor-undo.spec.js`,
   "a Spanish word typed on the Language tab is kept after a reopen / an English change"), on a third synthetic seed user
   whose board is translated into Spanish (`e2e/support/users-save-waits.rb`). Both passed on the fix, and failed with
   `button-settings.hbs:1547,1553` reverted (the field showed "perro"). CI does not run Playwright, so this guards local
   runs only. A rendering test would need most of the app stubbed, because the dialog's open step calls
   `currentUser.find_integration` without a guard.
2. Low, the rules assertion tested nothing: CONFIRMED (`parse_rules` splits on `=`, `utils/edit_manager.js:250`).
   The test now types "mi=mis" and checks `[["mi", "mis"]]`. A mutant writing `[]` now fails it.
3. Low, the harness stops before `set_inflection_hashes`, so close-time writes for untouched languages are untested:
   agreed. The reviewer's replica showed untouched saved inflections and rules survive. Follow-up.
4. Medium, already on develop: `update_translations` writes list entries by position (`utils/button.js:752-760`), so if
   the board's languages change order mid-session (a translation reload), words can swap languages. Identical before and
   after this change; reachability PLAUSIBLE. Follow-up issue draft in the PR.
