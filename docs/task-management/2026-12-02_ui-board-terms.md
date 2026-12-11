# 2026-12-02: wrong "board" words and two raw placeholders in UI locales

Issue: #1321 (wrong core terms table). Related: #1316, #1340. Branch: `claude/project-thread-e2wj0j`, off `develop` at `b666862`.

## Scope

- Every row of #1321's "Wrong core terms" table, using the term the issue lists from the hand-corrected strings
  (Tafeln, tableros, tableaux, tablice, pranchas, доски, 沟通板, 溝通板), in the text before ` [[ ` only.
- Arabic left out: open contributor PRs #1393 (board as لوحة) and #1392 (#1340 fixes) already change `ar.json`.
- `level_n2` in 9 locales and `back_to_category` in 5: the translation used a placeholder the English no longer has.

## Diagnosis (read-only, 2026-12-02)

- `i18n.t` takes placeholder names from the English default string, then swaps in the locale text
  (`app/frontend/app/utils/i18n.js:437,449`). A locale string whose placeholder name differs is never filled in, so
  the raw `%{n}` shows. `level_n2` English is `Level %{level}` (used in `components/badge-awarded.hbs:162`,
  `templates/caseload.hbs:396`); its translations were made from an older `Level %{n}` (the ` [[ ` text said so).
  `back_to_category` English is `Back to Category` with no placeholder (`components/focus-words.hbs:155`, screen
  reader text); es, pl, ru, zh and zh_TW were translated from an older `Back to %{category}`.
- A scan of every locale for translation placeholders that are not in the current English found only these two keys
  (plus `n_rooms` in es, a false positive: count strings fill `%{n}` through the count path, `i18n.js:488-504`).
- Locale file contents feed the offline shell's cache name (`lib/offline_shell.rb:158`), so no manual cache bump.

## Not done (follow-ups)

- The rest of the draft AAC glossary (Clear, Back, Home and others), pending a second-model cross-check and native review.
- `board_picker_board_count` shows "5 Tafel" because the locale string has one form; a `0 || 1 || %{n}` form would fix plurals.
- About 300 to 370 strings per locale were translated from older English and never refreshed.
- #1316 (translate task breaks placeholders) has its own session prompt; it needs the test database.

## Verification

- Every changed locale file parses as JSON; `git diff --stat` shows 39 changed lines across 10 locale files.
- Placeholder re-scan after the change: no locale shows a placeholder the English lacks.
- Not run: RSpec or Ember tests (value-only locale edits; no keys added or removed), and no screenshots.
