# Retranslate no_home_board_set from current English (2026-12-18)

Issue #1525 item 2. Branch `omer/fix/i18n-no-home-board`.

## English source

On `origin/develop` at `b26df3eac`, `public/locales/en.json` `no_home_board_set`
matches the issue text exactly:

> You haven't selected a home board yet. You can set one in your user settings.

No tags, apostrophe, or wording differ.

## What was wrong

`no_home_board_set` is read in `app/frontend/app/controllers/user/board-detail.js:7815`
and `:7824` through `i18n.t`, then shown with `modal.notice`. `i18n.t` renders the
part before ` [[ ` (`app/frontend/app/utils/i18n.js:447-449`).

The eight locales in this change still carried a translation of the old heading
`No Home<br/>Board Set`. That produced nonsense such as Spanish "No Home   Juego de
tablero" and Russian "Нет дома   Набор досок". The recorded English after ` [[ `
was still that old heading.

French, Polish and Portuguese already have usable translations, as the issue
says, and were left unchanged. Arabic is left unchanged until #1392 and #1393.

## What changed

- Retranslated `no_home_board_set` in de, es, ga, ja, ru, uk, zh, zh_TW from the
  current English. Each value records the current English after ` [[ `.
- Home-board wording follows each locale's `home_board` string, using the
  PR #1523 board terms: de Home-Board (`home_board`; `set_home_board` still
  says Heimtafel), es tablero de inicio, ga Bord Baile, ja ホームボード,
  ru домашняя доска, uk домашня дошка, zh 主沟通板, zh_TW 主溝通板.
- Spanish uses the formal usted form.
- Added `spec/lib/no_home_board_set_locale_spec.rb`. The spec pins the recorded
  English, rejects the old nonsense displayed strings, rejects a blank or
  English-copy displayed half, and allows only the markup and placeholders
  present in current English. It also requires German `no_home_board_set` to
  include the displayed `home_board` word `Home-Board`. It does not pin the
  other seven translation wordings, because no native speaker has reviewed
  those strings.

The translations were written by a language model. No native speaker has reviewed
them.

## Verification

- Red run of `spec/lib/no_home_board_set_locale_spec.rb` on the old values:
  `33 examples, 16 failures`. Each of the 8 locales failed the old-nonsense
  check and the recorded-English check. The markup check passed on the old
  displayed text because those eight strings had already dropped `<br/>` from
  the translation half while keeping it in the recorded English.
- After the translations: `python3 -m json.tool` succeeded on de, es, ga, ja,
  ru, uk, zh and zh_TW.
- `RBENV_VERSION=3.4.4 RAILS_ENV=test TZ=UTC bundle exec rspec` of the new spec
  plus the existing locale and i18n specs on this branch, after the first
  translations: `104 examples, 0 failures`.
- After the review follow-up added a non-empty / not-English displayed-half
  check, the same command: `112 examples, 0 failures`.
- After German `no_home_board_set` was changed to Home-Board to match
  `de home_board`, the German spec failed first on Heimtafel:
  `42 examples, 1 failure`. After the string change, `python3 -m json.tool`
  succeeded on `de.json`, and the same locale/i18n spec command:
  `113 examples, 0 failures`.
- `npm run lint:js:ci`: `eslint-todo-gate: OK — no new ESLint findings`.
- After merging current `origin/develop`, the locale/i18n spec command,
  including `spec/lib/share_warning_locale_spec.rb`: `158 examples, 0 failures`.
- Browser check reported for this change: the no-home-board Home toast was
  checked on a local fake account with no home board in Spanish, Japanese,
  Russian, Ukrainian and Simplified Chinese; each used the same home board
  wording as that language's `home_board` value. German, Irish and Traditional
  Chinese are not offered in the language picker, so they were not
  browser-checked. The browser check found German `no_home_board_set` used
  Heimtafel while `de home_board` is Home-Board. German was then changed to
  Home-Board and was not re-checked in the browser.
