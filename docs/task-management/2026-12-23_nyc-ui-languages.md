# Six more app languages, and a language picker that lists what we have

**Goal:** add machine-translated app text for the six languages NYC Public Schools covers that the app doesn't have
yet: Albanian (`sq`), Bangla (`bn`), Haitian Creole (`ht`), Korean (`ko`), Urdu (`ur`) and Uzbek (`uz`). Also list
`de`, `ga` and `zh_TW` in the picker (full files, but nobody could pick them), mark `pl` as auto-translated, and fix
three wrong native names.

**Why:** Chancellor's Regulation A-663 (amended June 2025) covers Albanian, Arabic, Bangla, Chinese, French, Haitian
Creole, Korean, Russian, Spanish, Ukrainian, Urdu and Uzbek.

**Not in scope:** board words, page sets, grammar data, voices, right-to-left menus, and wording in existing locales.

## Facts checked first (develop `f853f1502`)

- `rake extras:translate_ui_locales` translates only `*** ` values and raises when the locale file is missing
  (`lib/tasks/extras.rake`).
- `ruby i18n_generator.rb --merge` adds missing keys to every existing non-English file. Nothing creates a new one.
- `WordData.translate_locale_batch` takes risky words from `docs/translations/ui-word-choices.csv` and skips
  `ENGLISH_PINNED_LOCALE_KEYS`.
- `terms_termination_grace` must also stay English (`spec/lib/privacy_locale_english_pins_spec.rb`), but it is not in
  that list, so the task does translate it in a new file.
- `rtl_locales` holds Arabic and Hebrew, not Urdu. It drives board direction, not the app's menus.
- The mobile and desktop builds copy all of `public/locales` (`lib/tasks/extras.rake`).
