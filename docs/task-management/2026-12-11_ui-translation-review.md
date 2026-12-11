# 2026-12-11: model review of the UI translations (#1321, #1340)

Branch: `traci/fix/ui-translation-review`, off `develop` at `5784dfe09`. Follows #1462 and #1518.

## Scope

- **One word for an AAC board in each language** (#1321): Tafel (de), tablero (es), tableau (fr), tablica (pl),
  prancha (pt), доска (ru), дошка (uk), ボード (ja), 沟通板 (zh), 溝通板 (zh_TW), bord (ga).
- **The strings #1321 and #1340 list for a fluent read:** changed only where wrong.
- **Exit Boards and Like/Unlike this board**, which read as "exit signs" and "similar to this board".
- Values only, in the text before ` [[ `. No keys or English text changed. 4,365 strings: de 233, es 242, fr 388, ga 51,
  ja 61, pl 318, pt 1133, ru 318, uk 145, zh 764, zh_TW 712.
- Arabic left to #1392 and #1393, which a native speaker wrote.

## This is not a native-speaker review

Language models wrote and checked all of it, so #1321 and #1340 stay open. Irish needs a speaker most. Strings the
reviewers were least sure of:

- ga: `sync_saved_of_total`, `sync_card_folders_saved`, `sync_drawer_n_of_m_ready`, `sync_drawer_waiting_content_many`,
  `sync_picture_warning_many` (a number directly before a noun), `sync_role_liked_board`, `sync_starred_boards`.
- All languages: `board_level`, `telemetry_org_desc`, `modify_linked_communicator_boards`, `board_activations`.

## How it was checked

- One agent per language (ja and ga shared one) read each string against its English and where the app uses it. A second
  set of agents then read every changed line looking for errors: 10 confirmed fixes, all applied.
- Script: same keys in the same order, English references unchanged, placeholders and tags match the English, count
  strings have three forms, every file parses.
- Privacy and legal strings: the reviewers compared old and new, and three changed more than the board word, each
  closer to the English: ru `privacy_sharing_ai` said "exam hints" for "board suggestions", zh `pp_user_data_4_bold`,
  and zh_TW `pp_personal_pre`.

## Follow-ups

- German still says "Board" or "Home-Board" in many strings. It is understandable, but mixed with Tafel.
- `supervisee_sync_failed` puts the name in the English default text (`services/persistence.js`), so a translation never
  shows it.

## Consulted

`LEARNINGS.md` "Templates, i18n and modals"; `2026-12-02_ui-board-terms.md`; `2026-12-11_wrong-board-words-de-es-fr.md`.
