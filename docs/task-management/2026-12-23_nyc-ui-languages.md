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

- **Every risky-word cell is filled.** The drafted table matched all 80 `choose` rows. At first 22 of the 480 new cells
  were left empty as shaky. The second pass filled them with the word the rest of the file uses, so a label and the
  sentences about it match. Still worth a native speaker's first look: "modeling" in Urdu and Bangla (a loanword that
  can suggest fashion modeling), and "supervisor" in Korean (`관리자`, manager).
- **Consent, privacy, terms and AI authorization text stays in English** (25 keys per file, on top of the pinned
  ones), because all 12 existing languages keep the same keys in English and nobody has reviewed a translation.
- **Google's wording was not good enough to ship as it was** (Scot, 2026-12-23: fix first, then merge). Google read
  "board" as forum, council, notice board or plank in 6 to 47% of the strings that say it, in four of the six languages.
  Short labels were worse: "Privacy" became seclusion, "Terms" a hatchet and "Logging" timber in Korean, and "Fire
  Tablets" became tablets on fire in Uzbek. So a second pass went over every string:
  1. Claude retranslated the "board" strings and reviewed every string up to 200 characters with a risky word in it.
  2. A model from a different company then read every translated string, without being told who wrote it, and reported
     only wrong meanings.
  3. Claude settled each finding: take the fix unless it had a specific fault, and write down the reason for each "no".
  4. Strings reworded in step 3 went back to the other model.

## Results

"Changed" compares with Google's output as first pushed to this branch, out of 8,960 strings. It includes 54 to 87
strings per language (none in Urdu) where only a lost leading or trailing space came back. The counts are from before
the on-screen check below.

| Language | Still English, before | Still English, after | Changed | Findings from the other model | Fix taken | Fix edited | Rejected |
|---|---|---|---|---|---|---|---|
| Albanian `sq` | 275 | 198 | 2,287 (26%) | 1,399 | 1,219 | 160 | 20 |
| Bangla `bn` | 99 | 88 | 1,805 (20%) | 1,259 | 1,005 | 235 | 19 |
| Haitian Creole `ht` | 324 | 157 | 2,731 (30%) | 1,600 | 1,370 | 225 | 5 |
| Korean `ko` | 343 | 97 | 2,623 (29%) | 1,692 | 1,536 | 127 | 29 |
| Urdu `ur` | 137 | 122 | 2,401 (27%) | 1,644 | 1,220 | 386 | 38 |
| Uzbek `uz` | 691 | 189 | 3,079 (34%) | 1,673 | 1,520 | 136 | 17 |

- Rejected findings were mostly about facts only the code shows: "Blocked Cells" are cell phone numbers, the "Key" is a
  picture of a door key, and "Down-" is the first half of "Download". Others were product names, or a term already
  settled for the whole file.
- **On-screen check (2026-12-24):** ran the app locally with a made-up account and compared English with all six
  languages at 1180x820 and 390x844: Speak Mode and its menu, the board edit screen (panels closed, left open, right
  open), the main menu or sidebar, switch scanning settings, and the language picker. A script measured cut-off,
  overflowing and overlapping text, and every screen was also looked at. No missing letters.
  - Changed 34 strings: shorter labels on the edit screen and sidebar, a Yes/No toggle that mixed languages or spelled
    out the letter names, and a Korean Undo that broke in the middle of the word.
  - Removed 1,940 full stops that Urdu had at the end of a string where the English has none.
  - Left over: the Uzbek "Editing" badge covers part of the Exit link when a side panel is open (22px and 42px; English
    20px); Albanian "Tabela kryesore" is trimmed in the collapsed sidebar only; the ends of the Yes/No toggle are
    trimmed on a phone in Haitian Creole and Uzbek, with the words readable.
  - Load real fonts first. Without Bangla and Korean fonts the browser draws boxes and every width is wrong.
- What is still English: the pinned consent and privacy text, brand and font names, numbers and symbols, a few words spelled
  the same in both languages, and some English grammar examples.
- All 1,036 translated strings that say "board" now use the approved word, in all six languages.
- Every file has the same 8,960 strings as `en.json`. The first check of the raw output found 173 problems (mostly
  lost line breaks, bold tags turned into `**stars**` and a few lost links), all fixed or put back to English. The
  check script was shown six kinds of planted error and reported all of them.
- The six files add 7.4 MB (2.2 MB compressed) to the mobile and desktop packages.
- In a local build before the second pass, the picker lists 19 languages plus Backwards English, and Bangla and Urdu show no missing letters
  or cut-off buttons on the home page. Urdu text sits in the left-to-right layout, as Arabic does today.

## Follow-ups, not done here

- Right-to-left menus for Arabic and Urdu, and whether Urdu belongs in `rtl_locales` for boards.
- `terms_termination_grace` is pinned to English by a spec but missing from `ENGLISH_PINNED_LOCALE_KEYS`, so every
  translation run translates it and the spec then fails.
- The 12 languages already live were not checked this way. Five of them (`es`, `de`, `fr`, `ar`, `ru`) were sampled for
  lost edge spaces, and each has about 106 strings that run into the next word.
- `supervisee_sync_failed`: `services/persistence.js` and `utils/persistence.js` add the person's name to the English
  text only, so nobody using another language sees the name.
- A native speaker should pick first: Uzbek `doska` or `taxta` for board; Albanian for dwell; Urdu and Bangla for
  modeling.
- A browser set to `zh-TW` with no saved choice gets Simplified Chinese: `attempt_lang.js` calls
  `lang.replace(/-/, '_')` without using the result, so it asks for `zh-TW.json`.
- Whether Uzbek is also needed in Cyrillic.
- **The board edit bar is too tight for longer words.** The "Editing" badge is centred on top of the bar, so it covers part of the "Exit to Home" link when a side panel is open at iPad width. English overlaps by 20px, and the live Spanish and French overlap more. It needs a layout fix, not shorter words.
- **Two labels are English in every language:** "- Select -" in empty dropdowns (`bound-select.js`, `modern-select.js`) and the default sidebar's "Alert" (`app/models/user.rb`).
