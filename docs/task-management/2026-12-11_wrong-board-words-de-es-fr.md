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
- **Count strings show the wrong number** (reproduced by running the split logic, not in the app).
  `app/frontend/app/utils/i18n.js` splits on a single `|`, but the strings use `||`, so
  "0 A || 1 B || %{n} C" gives "1 B" for every count above 1 and "0 A" for a count of 1. It then calls
  `str.sub`, the browser's own method, which wraps the text in `<sub>` tags. `n_boards` is one of them.
