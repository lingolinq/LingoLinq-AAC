# Word-choice apply refreshes an old English tail (follow-up from #1616)

**Goal:** `rake extras:apply_ui_word_choices` can clear the report's "Translated from English that has changed
since" line when the shown word is already the chosen one and only the English after ` [[ ` is old.

**Source:** the Low finding in the review of #1616's fix commit f36410f9c
(https://github.com/lingolinq/LingoLinq-AAC/pull/1616#issuecomment-7961120086). Scot listed it in #1616's PR body as
a follow-up and chose not to push it there, to avoid restarting CI.

## Evidence (develop `2cd6dfd53`, includes #1616 merge 0c16ed9b1)

- `UiWordChoices.report` flags a key when `recorded_english(value) != en.json` (`lib/ui_word_choices.rb`, `report`).
- `UiWordChoices.apply` returns at `next if shown(current) == word` before any other check, so a value whose word
  is right but whose tail is old is never rewritten, with or without `force: true`.
- On the real locale files, `report` flags 26 keys across all 12 locales: `light_skin_tone` x12, `preferences` x8,
  `goal_colon` x5, es `n_rooms`. In all 26 the shown word equals the chosen word and the table's `english` equals
  en.json. `apply(..., force: true)` changes none of them and they stay flagged (checked with plain Ruby against
  f36410f9c, 2026-12-22).

## Plan

1. Red spec in `spec/lib/ui_word_choices_spec.rb`: `Tono De Piel Claro [[ Light Skin Tone` with en `Light` and a
   table row choosing `Tono De Piel Claro` is rewritten to `Tono De Piel Claro [[ Light`, listed as changed, and no
   longer flagged by `report`.
2. In `apply`, when the shown word equals the chosen word and the value has a ` [[ ` tail that differs from the
   current English, rewrite it with `locale_value(word, english)`. The shown word does not change, so this is safe
   for a native speaker's fix too. A plain value and a `*** ` value are untouched.
3. Locale files are not changed in this PR (translations are Omer's, #1525). Running
   `rake extras:apply_ui_word_choices LOCALE=all` afterwards rewrites only the 26 tails.

## Progress

- 2026-12-23: worktree `traci/fix/ui-word-choices-tail` from develop `2cd6dfd53`.
- 2026-12-23: red spec `rewrites an old English tail when the value already shows the chosen word, so the report
  clears` failed on develop for the right reason (got `Atrás [[ Go back`). Fix in `apply`; the file's 27 examples
  and `spec/models/word_data_spec.rb` pass (122 examples, 0 failures; the 1 pending is in `word_data_spec.rb`,
  unchanged here).
- Real locale files, run on a copy with plain Ruby: `apply` changes exactly 26 tails, 0 shown words change, a second
  run changes 0, and no locale's report still has the line. Locale files are not committed.
