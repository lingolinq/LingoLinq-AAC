# Clean up the machine-translated app text in the 12 live languages

**Goal:** fix lost spaces, broken placeholders and wrong meanings in `public/locales/` for `ar`, `de`, `es`, `fr`,
`ga`, `ja`, `pl`, `pt`, `ru`, `uk`, `zh` and `zh_TW`. This is the check the six new languages had in PR #1654, which lists
"the 12 languages already live were not checked this way" as a follow-up.

**Not in scope:** filling `*** ` strings, adding or removing keys, app code, the language picker, tú or usted, and the six
languages in #1654.

## Rules used

- A changed value stays in the machine format, `text [[ <current English>`. Nothing is marked reviewed.
- Plain values (no ` [[ `) count as approved, so they are left alone and listed when they look wrong.
- Not changed: words chosen in `docs/translations/ui-word-choices.csv`, values the locale specs pin (#1553, #1591, #1598), and
  `landing_feature_ai_desc` (open PR #1611).
- Consent, privacy, terms, AI authorization and account-deletion wording is not changed. Wrong ones are listed for Scot and
  Traci. Only lost edge spaces are restored there.

## Learnings read first

- `2026-12.md`: "A wrong-term sweep has to search by meaning, per language", "Filter for wrong words by what they are, not by
  whether the right one is there", "Check a machine translation's placeholders against its English", "a locale string with a
  different placeholder name shows it raw", "stale locale translator notes after an English rewrite", and "`{{t}}` locale HTML
  is trusted".
- Task logs: `2026-12-11_ui-translation-review.md` (the agreed word for "board" per language) and
  `2026-12-18_translation-glossary-in-repo.md`.

## Plan

1. A check script, shown planted errors before it is trusted.
2. Mechanical fixes: edge spaces, placeholders, tags, count forms.
3. A model from another company reads every translated string against the current English and reports wrong meanings only.
4. Each finding is taken, edited or rejected with a reason. Strings reworded in this step go back to that model once.
5. One commit per language.

## Results

Every file is compared with develop `1bd9551d9`. "Changed" includes about 60 to 90 strings per language where only the recorded
English after ` [[ ` was brought up to date, because the translation already matched it. "Second look" is what the other model
found when our own wordings went back to it once.

| Language | Strings changed | Wording | Spaces restored | Findings | Taken | Edited | Rejected | Second look |
|---|---|---|---|---|---|---|---|---|
| Arabic `ar` | 2,466 | 2,337 | 97 | 2,155 | 2,009 | 143 | 3 | 11 (3 rejected) |
| German `de` | 2,532 | 2,387 | 99 | 2,224 | 2,099 | 124 | 1 | 8 (6 rejected) |
| Spanish `es` | 1,751 | 1,584 | 96 | 1,433 | 1,337 | 95 | 1 | 7 (3 rejected) |
| French `fr` | 1,985 | 1,846 | 96 | 1,705 | 1,516 | 189 | 0 | 15 (2 rejected) |
| Irish (Gaeilge) `ga` | 2,597 | 2,460 | 105 | 2,314 | 2,098 | 215 | 1 | 19 (7 rejected) |
| Japanese `ja` | 2,174 | 2,081 | 21 | 1,794 | 1,687 | 104 | 3 | 5 (2 rejected) |
| Polish `pl` | 2,393 | 2,242 | 100 | 2,064 | 1,914 | 150 | 0 | 4 (2 rejected) |
| Portuguese (Brazilian) `pt` | 1,782 | 1,617 | 97 | 1,431 | 1,331 | 98 | 2 | 19 (13 rejected) |
| Russian `ru` | 2,601 | 2,456 | 96 | 2,230 | 2,052 | 176 | 2 | 14 (0 rejected) |
| Ukrainian `uk` | 2,523 | 2,401 | 108 | 2,197 | 2,045 | 150 | 2 | 7 (0 rejected) |
| Simplified Chinese `zh` | 2,825 | 2,733 | 16 | 2,488 | 2,273 | 214 | 1 | 17 (4 rejected) |
| Traditional Chinese (Taiwan) `zh_TW` | 2,935 | 2,847 | 16 | 2,510 | 2,223 | 286 | 1 | 20 (0 rejected) |
| **Total** | 28,564 | 26,991 | 947 | 24,545 | 22,584 | 1,944 | 17 | 146 |

- **The other model read every translated string**, 8,000 to 8,200 distinct ones per language, against the current English.
  Strings with an older recorded English were marked for it.
- **Rejected findings** missed something only the code shows, such as `key` being a picture of a door key.
- **The word-list CSVs were not sent to the other model.** The review preflight blocks every `.csv` by path. It got the meanings
  and the locale file's own terms instead, and the glossary was used when settling findings.
- **"Board" in German** was still "Board" in about 540 strings. They now say "Tafel", with "Home-Board" kept for the home
  board, because a spec ties `no_home_board_set` to `home_board`.
- **One wrong wording broke a feature:** in 11 languages the "type confirmed" box asked for a word the app refuses, so
  deleting an organization could not be confirmed (`components/confirm-org-action.js`).
- **Consent, agreement and access-approval text:** left as on develop. The first push had reworded some of it by mistake
  (see "Review fixes"). The ones that look wrong went to Scot and Traci separately.

## Review fixes (2026-12-29)

Traci's review of `54e019053` found three problems. The counts in the table above are from before these fixes, which changed
153 values.

- **A heading's second half was copied to labels on their own.** Headings such as "Forgot " + "Password" are translated in the
  target language's order, so the second half may say "forgotten". That text was then also written to every other key with the
  same English, such as the password field. Put back to develop in `de`, `es`, `fr`, `ga`, `pl`, `ru` and `uk`. A script that compares
  every heading part with other keys that share its English then found nothing else wrong. It also found lower-cased labels
  in `ru` and `uk`, fixed here.
- **`default_skin_tones`** is back to develop. The code uses the key for two texts, "Pale" and "Original Skin Tone".
- **Consent, agreement and access-approval wording** is back to develop: the keys in the review, plus
  `masquerade agreement`, `accept_and_continue`, `restrict_log_access`, `beta_welcome_step_agreement_body`,
  `request_supervision_access`, `request_supervision_intro`, `supervision_access_lower`, `request_submitted_message`,
  `register_continue_parent_approval` and `org_external_ai_processing_label`.
- **Smaller ones:** `bar`, `speak_menu_actions`, `sidebar_actions_simple`, `board_detail_storage`, `system_settings_col_email` and `uses`.

Follow-up: give setup's "Pale" its own key.

## Short-label meaning check (2026-12-29)

A model from another company (Codex) read every changed label of up to three English words, except heading halves: 13,000 values on
about 3,150 keys, each with its develop value and code lines that use it. It reported wrong meanings only.

- **321 findings, 105 acted on.** Another 24 labels had the same kind of mistake, so 129 values changed; 32 of them went back to
  develop. The new wordings went back to the model once.
- **Rejected, with reasons:** "Room" as "Group" and Irish "bord" are chosen words in `ui-word-choices.csv`; `full_feature_rate` shows
  seconds, so it is a speed; `goal_has_badges` is a check box; `scanning_size`, `account_sub_em` and others are right once the words
  around them are read; the rest were matters of taste.
- **Typical fixes:** "sleep" as a device's sleep mode (`sym_sleep`), "go" beside a search box as "navigate", percentage cut-offs read
  as "skill mastered" (`mastery`), and a "View" link as "appearance" (`view_log`).
- **`request_user_access`** is back to develop in 7 languages: it is access-request wording, which this PR does not change.

## On-screen check (2026-12-26 and 2026-12-29)

Local production build, made-up accounts only, 1180x820 and 390x844. A script measured text that is cut off, overlaps, leaves its
button or splits inside a word, and compared it with English. Screenshots were then looked at, not every one.

- **Captured in all 12 languages:** about 50 pages and 55 pop-ups on desktop, including settings, evaluation, admin, the board editor
  and Speak Mode; and sign-in, register, forgot password and forgot login at both widths. German, Polish, Ukrainian and Irish also had
  everything at the phone width; the others had the main screens there.
- **331 labels shortened or reworded**, mostly drop-down choices, board editor captions and board statistics. A few were wrong words
  only noticed in place, such as the Y/N switch showing "north" and "Monday".
- **Not seen:** most messages, tooltips and states that need special data, and the quick evaluation steps outside English, German,
  Polish and Ukrainian on desktop.
- **Layout problems text can't fix** (most are in English too): the "Editing" badge covers "Exit to Home" in the board editor; the
  "Viewing" pill, some pop-up button rows and the pricing tables run off a phone screen; the evaluation report's feature table is cut
  off on phones; a room's four number tiles are too narrow on phones; some chosen words (Share, Copy,
  Settings) are wider than their panel; long drop-down choices end in "..." on phones.

## Checks

- Every file parses, the key set and order match develop, and no line was reformatted.
- Placeholders, tags, count forms and edge spaces match the English in every string this PR may change. The check script was shown
  15 planted errors and reported all of them.
- Chosen words, spec-pinned values, plain values, dead keys and `landing_feature_ai_desc` are unchanged.
- After the short-label and on-screen edits: the file check reports 0 problems outside consent and policy text, and
  16 locale, word-table, privacy-pin, disclosure, translate-task and language-picker spec files pass: 405 examples, 0 failures, 1 pending.
- After merging develop with #1654: 322 examples, 0 failures, 1 pending (an old stub), in the locale, word-table, privacy-pin,
  disclosure, translate-task and language-picker specs.

## Issue #1525: what this covers

- **Item 1** `share_warning` and **item 2** `no_home_board_set`: Arabic, the last language open for both.
- **Item 3:** `unlisted` and `change_privacy_explainer`. The other keys in item 3 are policy text, listed for Scot and Traci.
- **Item 5:** all of it that still exists, except `translate_google_disclaimer_body` (listed). Two Ukrainian keys on the list are gone
  from the app.
- **`view_manage_communicators`** in the languages that still had the old English.
- **Spanish evaluation screens** (#1553 follow-ups), and `pm` in German and Traditional Chinese. The optional Spanish `pm` style is not done.
- **Not covered:** item 4 (PR #1611), item 6 (code), missing keys, dead keys, `*** ` strings, board history words, the two strings from
  #1646, and a native-speaker review.

## Follow-ups, not done here

- The caseload's report button reads out a raw `%{un}` in translated languages: `usage_reports_for` is called without the name there.
- The sign-in boxes have English placeholder text in the code ("username", "password").
- `library` and `off` are each used for two meanings, so one translation can't fit both places.
- About 35 strings are plain English in all 12 files with no `*** ` marker (pricing, print and download tips, landing
  lines), so no translation run will ever pick them up.
- Two approved Polish strings show a stray `[[` on screen: `dwell-release` and `app_speak_mode_folders` lost the space before it.
- `en.json` lost the line breaks in `inflection_overrides_examples` and `board_keys_examples`.
- Counted words with one form (`n_events`, `seconds_ago`...) can't be right for every number, and Polish, Russian and Ukrainian need
  more than three count forms.
- Text nobody flagged still mixes some terms: AAC and its local abbreviation (Spanish, Portuguese), mainland wording in
  Traditional Chinese, and "organization" in Arabic.
- One English key does two jobs in `by` and `for_lower`, so no translation fits both places.
- No native speaker has read any of this.
