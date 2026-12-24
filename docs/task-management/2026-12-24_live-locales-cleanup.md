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
