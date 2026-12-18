# Retranslate share_warning from current English (2026-12-18)

Issue #1525 item 1. Branch `omer/fix/i18n-share-warning`.

## What was wrong

`share_warning` is read in `app/frontend/app/components/approve-board-share.hbs:17`.
`{{t}}` returns `htmlSafe` (`app/frontend/app/utils/template_helpers.js:255-256`), so
locale text is not escaped. `i18n.t` renders the part before ` [[ `
(`app/frontend/app/utils/i18n.js:447-449`) and HTML-escapes only the interpolated
`board_key` (`i18n.js:14-21`, `i18n.js:469`, `i18n.js:480`).

On `develop` at `970b5ae5c`, `public/locales/en.json` reads:

> Someone has shared the board `<b>%{board_key}</b>` with you. Accepting will give them access to any of your linked boards at the same share level.

Issue #1525 quotes that sentence without the `<b>` tags.

The 11 locales in this change still carried translations of the older English
("Would you like to accept this share? ... able to see any boards you have created
that are linked from this board"). That wording is the wrong actor and the wrong
permission: accepting gives the sharer access to the recipient's linked boards at
the same share level, which can include editing.

Arabic is left unchanged until #1392 and #1393 land.

## What changed

- Retranslated `share_warning` in de, es, fr, ga, ja, pl, pt, ru, uk, zh, zh_TW
  from the current English. Each value keeps `<b>%{board_key}</b>` and records the
  current English after ` [[ `.
- Board terms follow PR #1523: Tafel/Tafeln, tablero/tableros, tableau/tableaux,
  bord/boird, ボード, tablica/tablice, prancha/pranchas, доска/доски, дошка/дошки,
  沟通板, 溝通板.
- Spanish uses the formal usted form, and names the recipient as the owner of
  the linked boards (`de usted`) so `sus` cannot be read as the sharer's boards.
- Portuguese says `pranchas vinculadas que pertencem a você`, which names the
  recipient as owner. `suas` can mean "your" or "his/hers".
- German, Russian and Ukrainian attach "same share level" to the access, not to
  the boards.
- Added `spec/lib/share_warning_locale_spec.rb`. The spec checks structure
  (placeholder, recorded English, extra HTML/`{{`), not translation meaning.

The translations were written by a language model. No native speaker has reviewed
them.

## Verification

- Red run of `spec/lib/share_warning_locale_spec.rb` on the old locale values:
  45 examples, 33 failures. Each of the 11 languages failed the bold-placeholder
  check, the recorded-English check, and the HTML example. The HTML example
  failed on the old values because they had no `<b>` tags, not because they
  contained stray markup.
- After the translations: the same spec, 45 examples, 0 failures.
- Existing locale and i18n specs listed in the PR: 116 examples, 0 failures
  (includes the new spec). Re-run after the review wording fixes: 116 examples,
  0 failures.
- `python3 -m json.tool` on each of the 11 changed locale files: parse OK.
- `npm run lint:js:ci`: `new=0`.
