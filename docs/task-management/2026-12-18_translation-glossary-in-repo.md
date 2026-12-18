# Put the translation glossary and wrong-meaning word list in the repo

**Goal:** contributors working on `public/locales` (Spanish first) couldn't see the AAC glossary or the list of
multi-meaning English words, because both only existed in a private planning folder. Put them in the repo, labeled
provisional, with a read-only scan.

**Scope:** docs, data and one read-only script. No app code, no locale string changes.

## Evidence

- Root cause of wrong-meaning strings: `WordData.translate_locale_batch` (`app/models/word_data.rb`, around line 737)
  and `WordData.translate_batch` (around line 690) send bare strings to Google Translate v2 (`query_translations`,
  around line 836) with no context.
- Board translation also stores the first Google answer in the shared word table (`persist_translation`, `||=`,
  around line 896), so a wrong sense is reused for later boards. `TRANSLATION_OVERRIDES` (around line 635, only
  `who` for Spanish) is the existing override hook.
- Scan on `develop` `9ef932c`: the same wrong meanings appear in all 12 non-English locales (for example Light
  theme as "illumination" in all 12, "3 left" as "left side" in all 12, `back_lower` as the body part in es, zh,
  zh_TW, French Back as "Dos" in 5 keys). Output reproducible with `python3 scripts/i18n_multi_meaning_scan.py`.
- Glossary `current_in_app` refreshed from `develop` `9ef932c`: 15 rows had changed since the 2026-12-07 draft
  (mostly fixed by #1518, #1523, #1531, #1553), marked `ok` where they now match the proposal; `ru` `home_board`
  changed away from the proposal and is left for the reviewer.

## Decisions

- Scot, 2026-12-18: the glossary, word list and findings are CC BY 4.0. Volunteer translators license their text under
  CC BY 4.0 and are credited by the name they choose, instead of handing over ownership. `docs/TRANSLATIONS.md` is
  updated to say so; a lawyer check of that wording is recommended before merge.

## Not done here

- No locale string fixes (they need a native-speaker check first).
- Board button labels weren't checked: the Spanish starter boards aren't on production and board content isn't in
  the repo.
- The in-app fix (context or overrides for board translation, an LLM with the glossary for the UI task) is a
  follow-up issue.

## Review round 1 (Traci, 2026-12-18)

- F1 (fixed): `check` is the gift or discount code button (`app/frontend/app/components/subscription-form.hbs`,
  `check_gift`), not a cheque. The word-list row now says "verify", pl "Czek" is the wrong one, and the es
  "Cheque" suggestion is gone. My first reading guessed the sense from the word alone, which is the same mistake
  the list is meant to prevent: check the template before assigning a sense.
- F3 (fixed): `background_split_back` is the first half of "Back-ground" (`user/board-detail.hbs`), noted in the
  findings and the word list.
- Pointer in `docs/TRANSLATIONS.md` now says the files are provisional.
- F2 (for Scot, not in this PR): CC BY 4.0 inbound terms need a translators credit record (name, language, date,
  licence) before the first CC BY translation merges, plus the lawyer check.
- Merged `develop` to clear an append conflict in `learnings-archive/2026-12.md`.

## Review round 1, follow-up (Traci, 2026-12-18)

- Verdict "ship". F2 lowered to Low: the About page's Attributions section (`about.hbs`) is the simple place to
  credit volunteer translators.
- Fixed: the `save` row now names the pricing label `save_25_percent` ("save 25%") as the place where "save money" is right.
- Merged `develop` again to clear a second append conflict in `learnings-archive/2026-12.md`.
