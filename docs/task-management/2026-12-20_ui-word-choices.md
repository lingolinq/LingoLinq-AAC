# Translate risky UI words with a chosen word, not a Google guess (#1614)

**Goal:** when a UI locale is machine translated, English strings with more than one meaning ("Back", "Clear",
"Home", "Light", "Play", "May", "PIN" ...) should come out in the meaning the app uses, the first time, in every
language. Builds on #1577 (word list, glossary, scan in `docs/translations/`).

**Scope (Scot approved all five steps, 2026-12-20):**
1. A table of chosen words per risky key, per language: `docs/translations/ui-word-choices.csv`.
2. `WordData.translate_locale_batch` uses the table for those keys instead of Google; a risky key with no chosen
   word for the language stays English (`*** `) and is reported.
3. A printed report at the end of `rake extras:translate_ui_locales` (not a CI gate).
4. Apply the table to the 12 live locales, overwriting only machine-translated or `*** ` values, never a plain
   (human-approved) value.
5. A new-language checklist in `docs/TRANSLATIONS.md`.

Scot also approved shipping the step 4 words without a feature flag, labeled provisional in the table, because
they replace known-wrong machine translations of the same strings.

## Evidence (develop `3417d79`)

- `translate_locale_batch` (`app/models/word_data.rb`) sends each `*** ` string to `query_translations`
  (Google Translate v2, `format=text`, no context). v2 has no context or glossary parameter.
- Google Cloud Translation Advanced (v3) glossaries force one term everywhere it appears (checked
  https://docs.cloud.google.com/translate/docs/advanced/glossary on 2026-12-20), which would also hit "Back-" in
  `background_split_back`; it also needs v3 credentials. Not used.
- Locale value formats (`docs/TRANSLATIONS.md`): plain = approved, `text [[ English` = machine translated,
  `*** English` = untranslated. Chosen words are written as `word [[ English`, so they read as not yet approved.
- `JSON.pretty_generate(JSON.parse(file))` reproduces every locale file except the trailing newline.
- Key meanings checked in the templates, for example `sym_home` is a symbol card under "places" (a home, not the
  home board), `key` is the board's URL key (not a keyboard key), `skin_label_light` is a skin tone,
  `light` and `board_detail_light_short` are the light theme.

## Decisions

- Table is keyed by locale key (not by English word), one column per locale, so capitalisation, punctuation and
  grammar are exact and a new language is one new column.
- Marked `skip` (Google still translates them): `background_split_back` (half of "Back-ground"),
  `save_25_percent` (pricing), `sync_one_board_lower` (counted "1 board"), `key` (board URL key; the word list's
  "keyboard key" tag is wrong for it), `sentence_bar_action_switch` (meaning unclear), `contact_highlight` (the "Us"
  half of "Contact Us").
- Counted strings `n_rooms` and `board_picker_board_count` are `choose` rows. A cell keeps the shape the locale
  already uses (a single word, or `0 X || 1 X || %{n} X` forms), so only the meaning changes, not how the
  number is added.
- Words that were understandable but not the most usual choice (for example German "Erledigt", Portuguese "Feito")
  were kept: the table changes meaning errors, not style.

## Results

- 80 `choose` rows and 6 `skip` rows. Applied to the 12 locales with the same `UiWordChoices.apply` the rake task
  calls (run with plain Ruby 3.3, since this cloud session has no Ruby 3.4 or database): 444 strings changed, no
  approved (plain) value overwritten, nothing stale or missing. `git diff --check` clean, trailing newlines kept.
- The RSpec suite couldn't run here (Ruby 3.4.13 isn't installable from this network, and no Postgres or Redis
  is running). A plain-Ruby smoke test of `lib/ui_word_choices.rb` mirroring the new spec's cases passed 18 of 18.
  CI runs the real specs.
- A chosen word applies only while the table's English matches the string's current English; if the English
  changed, the key stays English and is reported, so a stale choice can't ship.

## Not done here

- Board button translation (`translate_batch`): "back" can be the body part on a user's board, so no forced
  meaning there.
- No native-speaker review. Every chosen word is an AI draft (Claude Opus 5.5) and labeled provisional.

## Review round (2026-12-22)

Red-team review on the PR (head e1d352692): no Critical or High, two Medium, four Low. Fixed here:

- F1: `apply` replaced every ` [[ ` value, but native-speaker fixes keep that tail too. It now replaces only
  `*** ` values by default, lists a differing ` [[ ` value under `edited`, and replaces it only with
  `FORCE=1`. This PR's own one-time apply ran with the old behaviour. The reviewer traced all 444 changed strings
  to old bulk or machine commits, none to native-fix PRs.
- F2: the CSV reader now ignores a leading BOM, and raises on a quote that is never closed, a stray quote, text
  after a closing quote, a row whose field count differs from the header, a duplicate key, or a table with no
  rows. Both real tables still read the same as Ruby's csv library (86 rows each).
- F3: `report` flags a ` [[ ` value whose recorded English differs from en.json.
- F4: a real-table spec checks that every chosen word keeps the English placeholders (count forms may add
  `%{n}`). A planted `%{x}` in one cell makes it fail.
- This PR's own apply spec changed with F1 (the spec it encodes changed): the old "replaces a machine
  translation" case is now split into the `*** ` case, the kept native fix, and the forced replace.

Evidence: a plain-Ruby harness mirroring the new spec cases. On the old `lib/ui_word_choices.rb`, 9 of 14 checks
fail (5 parser, 3 apply, 1 report; the placeholder guard passes on both, as a guard should). On the new code,
all 14 pass. RSpec still can't run in this cloud session, so CI runs the real specs.

F5 and F6 (a separate key for the Tobii product name, a `pm` row, German and French term consistency) are
logged as follow-ups in the PR body for the native review in #1340.
