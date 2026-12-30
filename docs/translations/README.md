# Translation glossary and wrong-meaning word list

**Status: provisional. AI drafts, not reviewed.** Everything in this folder was drafted by an AI model (Claude Opus 5.5) in December 2026. Nothing here counts as reviewed until a named native-speaker reviewer signs it off, and nothing should ship as "reviewed" on the strength of these files alone. Use them to guide translation and to point reviewers at the strings most likely to be wrong.

How to contribute translations in general: [TRANSLATIONS.md](../TRANSLATIONS.md).

## What's here

| File | What it is |
|---|---|
| `glossary/<lang>.csv` | About 49 core app terms per UI language (board, folder, communicator, Speak Mode, Clear, Back, Home...), with the term the draft proposes and why. One file per language in `public/locales` (ar, de, es, fr, ga, ja, pl, pt, ru, uk, zh, zh_TW). The languages added on 2026-12-23 (bn, ht, ko, sq, ur, uz) don't have a glossary yet. |
| `ui-word-choices.csv` | The chosen word, per language, for each app string whose English has more than one meaning (80 keys, plus 6 marked `skip` with the reason). The translation task uses these instead of asking Google (see below). |
| `multi-meaning-words.csv` | 86 English words with more than one meaning (back, clear, home, play, light, left, May, am, PIN...). Each has the meaning the app wants and when the other meaning is actually right. |
| `wrong-meaning-findings-2026-12-17.md` | Where those words are still wrong in the app today, plus draft Spanish and Arabic fix lists. |
| `../../scripts/i18n_multi_meaning_scan.py` | Read-only scan: for each word in the list, what every locale shows today. |

## What each term means in LingoLinq

- **Board:** an AAC communication board, a grid of buttons with words and pictures. Not a committee, plank, blackboard or circuit board.
- **Home board:** the board a communicator starts on. **Home** on a button means "go to the home board", not a house.
- **Folder:** a button that opens another board.
- **Communicator:** the person who uses AAC to talk.
- **Supervisor / Supporter:** a parent, therapist, teacher or aide linked to a communicator, who can help edit their boards and see reports.
- **Modeling:** aided language modeling, where an adult points to buttons while speaking to show how to use the board.
- **Core words:** core vocabulary, the small set of words used most often.
- **Speak Mode:** the mode used to communicate (as opposed to editing).
- **Clear / Back / Home:** actions on buttons. Clear the message, go back one board, go to the home board.
- **Sentence bar:** the bar at the top that shows the message being built.
- **Scanning / Dwell:** ways to select buttons without touch. Switch scanning, and dwelling (resting the gaze or pointer) with eye gaze.
- **Room:** a group or class inside an organization (school, clinic). Not a bedroom or hotel room.
- **Logs / Reports:** records of what was said, and the reports built from them.

## Glossary columns

- `key`: the string's key in `public/locales/<lang>.json`. `app_uses`: how many places in the app use it.
- `current_in_app`: what the locale file shows on `develop` at `9ef932c` (2026-12-16). A value starting `*** ` is untranslated (English shows).
- `proposed_term`: the draft's pick. Where the draft isn't sure, `why` says "reviewer picks".
- `status`: `wrong` (wrong meaning), `inconsistent` (two words for one thing), `untranslated`, `style` (understandable but awkward or the wrong form), `ok`.
- `confidence`: the draft's own confidence. Low means a native speaker has to decide.
- `reviewer_decision`, `reviewer_correction`, `reviewer_note`: blank, for the reviewer.

## Word list columns

- `aac_sense_tag`: the meaning we want, written as a hint for the translator, for example "back (go back to the previous board/screen)". Give the translator the tag, then use only the translated word.
- `wrong_senses`: meanings translators tend to pick instead.
- `other_sense_is_right_when`: when the other meaning is correct. For example, "back" on a body-parts board really is the body part.
- `where`: `ui` (app text), `board` (button labels on boards) or `both`.
- `seen_wrong_2026_12_17`: what the scan found in the UI locales. Board button labels weren't checked.

## Chosen-word table columns

- `key`, `english`: the string's key and its English in `public/locales/en.json`. A chosen word only applies while `english` still matches. If the English changes, a new translation run keeps the string in English until the row is updated, and the report flags any string already translated from the old English.
- `meaning`: the meaning the app uses there, from the word list (more specific where needed, for example `sym_home` is a picture of a home, not the home button).
- `action`: `choose` (use the word in each language column) or `skip` (not really risky here, translate it the usual way; `note` says why).
- One column per locale file (`ar` ... `zh_TW`): the exact text to show, with capitals, punctuation and any trailing space. An empty cell means no word has been chosen for that language yet, and the string stays in English.

`rake extras:translate_ui_locales` uses the table: a `choose` key gets its chosen word (written as `word [[ English`, so it still reads as not yet approved), and a key with no chosen word stays in English instead of shipping Google's guess. At the end it prints anything still in English, any shown word that differs from the table, and any risky English that has no row yet. `rake extras:apply_ui_word_choices LOCALE=<lang>` (or `all`) puts the chosen words into a locale file that's already translated. By default it only replaces `*** ` values. A `[[` value that differs from the table is listed instead, because a native speaker's fix keeps the `[[ English` tail too; check it, then update the table or rerun with `FORCE=1`. It never replaces a plain (approved) translation. When a `[[` value already shows the chosen word but its English after `[[` is old, it rewrites only that English, so the report's "English that has changed" line clears.

**To fix a risky word as a native speaker or reviewer,** change its cell in this table as well as the locale file. Otherwise the table and the app disagree, and the next run reports it.

## How to use them

1. **Before translating**, give the translator (person, LLM or tool) the `aac_sense_tag` for any word on the list, and the glossary term for the language.
2. **In review**, put strings whose English is on the list first, so the reviewer checks them before anything else.
3. **After any translation run**, run `python3 scripts/i18n_multi_meaning_scan.py --lang <lang>` and look for the wrong meanings.

## License

The files in this folder (the glossaries, the word list and the findings) are offered under [Creative Commons Attribution 4.0 (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/), the same license as the OpenAAC language data, so other AAC projects can reuse them with credit to LingoLinq. Reviewers' corrections are offered under the same license, and each reviewer is credited by the name they choose (or not named, if they prefer). The scan script is part of the LingoLinq code and is covered by the repository's AGPLv3 license.
