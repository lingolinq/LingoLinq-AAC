# Translation glossary and wrong-meaning word list

**Status: provisional. AI drafts, not reviewed.** Everything in this folder was drafted by an AI model (Claude Opus 5.5) in December 2026. Nothing here counts as reviewed until a named native-speaker reviewer signs it off, and nothing should ship as "reviewed" on the strength of these files alone. Use them to guide translation and to point reviewers at the strings most likely to be wrong.

How to contribute translations in general: [TRANSLATIONS.md](../TRANSLATIONS.md).

## What's here

| File | What it is |
|---|---|
| `glossary/<lang>.csv` | About 49 core app terms per UI language (board, folder, communicator, Speak Mode, Clear, Back, Home...), with the term the draft proposes and why. One file per language in `public/locales` (ar, de, es, fr, ga, ja, pl, pt, ru, uk, zh, zh_TW). |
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

## How to use them

1. **Before translating**, give the translator (person, LLM or tool) the `aac_sense_tag` for any word on the list, and the glossary term for the language.
2. **In review**, put strings whose English is on the list first, so the reviewer checks them before anything else.
3. **After any translation run**, run `python3 scripts/i18n_multi_meaning_scan.py --lang <lang>` and look for the wrong meanings.

## License

The files in this folder (the glossaries, the word list and the findings) are offered under [Creative Commons Attribution 4.0 (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/), the same license as the OpenAAC language data, so other AAC projects can reuse them with credit to LingoLinq. Reviewers' corrections are offered under the same license, and each reviewer is credited by the name they choose (or not named, if they prefer). The scan script is part of the LingoLinq code and is covered by the repository's AGPLv3 license.
