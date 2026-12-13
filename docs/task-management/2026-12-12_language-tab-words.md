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
  - Nothing else writes it.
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
4. A Language-tab change marks the open visit as changed (`utils/dialog_edit.js`), so the visit gets an undo step and
   leaving edit mode asks first.

Alternative considered: make the list the record, with the rebuild leaving existing entries alone. Smaller, but it
changes `update_translations`, which every button runs, and the stand-in word for a language with no saved word follows
the label only because of that rebuild.

Known and left:
- A reopen keeps every word from the earlier visit's hash, so a board translation that finished meanwhile does not
  replace them on that button. This is rare, and a three-way merge would be needed.
- A word cleared to empty shows and saves the label, as an untranslated language does. That is the existing stand-in
  behaviour.

Tests: QUnit for the handler (both writes), reopen, a label change after typing, a stand-in following the label, an
inflection surviving a reopen, a Language-only visit making an undo step, and saved words never being written. Browser
probes in both views.

## History: the first try (not on this branch)

On `traci/wip/language-tab-first-try`:
- The first fix laid the button's list over the saved words at open. It froze the stand-in word.
- The second made the label and speech inputs write the hash. Its review (fifth on #1537) found that the inflection and
  replacement boxes still wrote only the list (F1), that no test covered the template wiring (F2), and that a
  Language-only visit left no undo step (F5).
