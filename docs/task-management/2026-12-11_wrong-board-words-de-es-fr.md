# 2026-12-11: wrong "board" words in German, Spanish and French

Issue: #1321 (one term for "board" per language). Follows #1462. Branch: `traci/fix/wrong-board-words`,
off `develop` at `aca635d0d`.

## Scope

- Only strings where the machine translation means something else: board of directors, council or committee
  (Vorstand, Gremium, junta, conseil), circuit board or motherboard (Platine, placa base, carte mère), plank
  (Planke), deck of cards (jeu de cartes) and hotel "full board" (Vollpension, pensión completa, pension complète).
- Terms: Tafel and Heimtafel (de), tablero and tablero de inicio (es), tableau and tableau d'accueil (fr). These are
  the terms #1462 set, or the home-board terms already in the files.
- Values only, in the text before ` [[ `. No keys added or removed. 254 strings: de 117, es 67, fr 70.
- The whole string was rewritten where the word change left it wrong ("Junta de compras" for "Purchase Board").

## Consulted

`LEARNINGS.md` "Templates, i18n and modals"; `2026-12-02_ui-board-terms.md`.

## Verification

- Placeholders in every changed string match its English reference; each file parses as JSON; same keys as before.
- `spec/lib/lingo_linq/ai_disclosure_surfaces_spec.rb`, which reads every locale file: 19 examples, 0 failures.
- An independent agent read all 254 strings; its three wording errors were fixed (`home_tour_slp_model_b3` in fr and
  es, `modify_linked_communicator_boards` in de).
- No native speaker has read these. #1321 stays open for that.

## Follow-ups

- Off words that were left: de "Brett" and the loanword "Board", es "placa" and "foro", fr "planche", "carte",
  "plateau" and "forum", and the other languages.
- `too_many_labels_message` and `boards_filter_truncated_hint` pass a `count` that the sentence already shows, so the
  count path adds it again. English reads "50 Showing the first 50 matches. ...s". In most other languages the
  chosen form still shows a raw `%{count}`, because only the first match in the string is filled in. Arabic keeps two garbled
  separators, left for #1392 and #1393, which change `ar.json`.

## Count strings (added to this branch)

- **Fault:** `i18n.t` split on a single `|`, but the strings use `||`, so "0 A || 1 B || %{n} C" gave "1 B" for every
  count above 1 and "0 A" for a count of 1. It then called `str.sub`, the browser's own method, which adds `<sub>` tags
  and never fills in `%{n}`. Both date from the first i18n commit. English loads no locale file
  (`initializers/attempt_lang.js`), which is why nobody saw it in English.
- **Reach:** about 35 to 48 strings in each of the 12 other languages (board, session, minute, supervisor counts).
- **Fix:** `i18n.count_form` splits on `||` and replaces `%{n}`. A translation with fewer than three forms uses its
  last one. Machine translation had turned `||` into `_._` in 41 strings (zh 36, ru 2, zh_TW 2, de 1); restored. Japanese
  `n_uses` had its separators misplaced; rewritten.
- **Tests:** four examples in `tests/utils/i18n-test.js`, red before the fix (`<sub>0 tableros </sub>`), green after.
  i18n filter: 58 pass, 0 fail, 1 skipped (already skipped).
- **Adversarial review:** old and new output compared in node for 112 count calls in all 13 locales. No regression, and
  English is unchanged.
