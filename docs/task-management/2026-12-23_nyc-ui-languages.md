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

## Decisions

- **Shaky words stay in English.** The drafted table matched all 80 `choose` rows. 22 of the 480 new cells are empty
  because the drafted word could mislead: Haitian Creole `play`, `core_label` and the three `modeling` keys; Korean
  "supervisor" (4 keys, reads as overseer); Uzbek "board" (4 keys, reads as blackboard); Urdu "communicator" (3 keys,
  a transliteration that reads as a device); and `modeling` in Bangla and Urdu (3 keys each, mostly means fashion
  modeling). The Urdu word for "Like" was corrected, because the draft had pasted the Bangla one.
- **Consent, privacy, terms and AI authorization text stays in English** (25 keys per file, on top of the pinned
  ones), because all 12 existing languages keep the same keys in English and nobody has reviewed a translation.
- **Sentences where Google read "board" as forum, council, notice board or plank stay in English.** It did that in
  47% of the Uzbek strings that say "board", 23% of the Korean, 14% of the Haitian Creole and 6% of the Albanian
  (0 to 4% in the languages already live, by the same rough word search). Bangla and Urdu had none.

## Results

| Language | Machine translated | Still English | Of those, kept English for a wrong "board" |
|---|---|---|---|
| Albanian `sq` | 8,685 | 275 | 66 |
| Bangla `bn` | 8,861 | 99 | 0 |
| Haitian Creole `ht` | 8,636 | 324 | 145 |
| Korean `ko` | 8,617 | 343 | 237 |
| Urdu `ur` | 8,823 | 137 | 0 |
| Uzbek `uz` | 8,269 | 691 | 489 |

- Every file has the same 8,960 strings as `en.json`. The first check of the raw output found 173 problems (mostly
  lost line breaks, bold tags turned into `**stars**` and a few lost links), all fixed or put back to English. The
  check script was shown six kinds of planted error and reported all of them.
- The six files add 7.2 MB (2.1 MB compressed) to the mobile and desktop packages.
- In a local build, the picker lists 19 languages plus Backwards English, and Bangla and Urdu show no missing letters
  or cut-off buttons on the home page. Urdu text sits in the left-to-right layout, as Arabic does today.

## Follow-ups, not done here

- Right-to-left menus for Arabic and Urdu, and whether Urdu belongs in `rtl_locales` for boards.
- `terms_termination_grace` is pinned to English by a spec but missing from `ENGLISH_PINNED_LOCALE_KEYS`, so every
  translation run translates it and the spec then fails.
- A new translation run would bring the wrong "board" sentences back, because they are stored as `*** ` values.
- A browser set to `zh-TW` with no saved choice gets Simplified Chinese: `attempt_lang.js` calls
  `lang.replace(/-/, '_')` without using the result, so it asks for `zh-TW.json`.
- Whether Uzbek is also needed in Cyrillic.
