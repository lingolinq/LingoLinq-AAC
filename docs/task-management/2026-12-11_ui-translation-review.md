# 2026-12-11: model review of the UI translations (#1321, #1340)

Branch: `traci/fix/ui-translation-review`, off `develop` at `5784dfe09`. Follows #1462 and #1518.

## Scope

- **Replaced the wrong words for an AAC board** (#1321) with one agreed word per language: Tafel (de), tablero (es), tableau (fr), tablica (pl),
  prancha (pt), доска (ru), дошка (uk), ボード (ja), 沟通板 (zh), 溝通板 (zh_TW), bord (ga).
- **The strings #1321 and #1340 list for a fluent read:** changed only where wrong.
- **Exit Boards and Like/Unlike this board**, which read as "exit signs" and "similar to this board".
- Values only, in the text before ` [[ `. No keys or English text changed. 4,732 strings: de 239, es 256, fr 413, ga 60,
  ja 174, pl 417, pt 1139, ru 383, uk 155, zh 774, zh_TW 722.
- Arabic left to #1392 and #1393, which a native speaker wrote.

## This is not a native-speaker review

Language models wrote and checked all of it, so #1321 and #1340 stay open. Irish needs a speaker most. Strings the
reviewers were least sure of:

- ga: `sync_saved_of_total`, `sync_card_folders_saved`, `sync_drawer_n_of_m_ready`, `sync_drawer_waiting_content_many`,
  `sync_picture_warning_many` (a number directly before a noun), `sync_role_liked_board`, `sync_starred_boards`.
- All languages: `board_level`, `telemetry_org_desc`, `modify_linked_communicator_boards`, `board_activations`.

## Privacy and consent wording corrected

Wrong before this branch; corrected to match the English with Traci's approval (2026-12-11):

- `privacy_sharing_ai_vendors`: zh and zh_TW said "anonymized" for "pseudonymized", fr said "anonymized" for "scrubbed",
  and de said "deletion" where the English is about retention.
- `eu_ai_consent_modal_how_it_works`: zh and zh_TW said "without your consent" for "without this consent".
- `pp_user_data_1_pre` (fr): "login records" for usage logs.
- `privacy_sharing_ai` (pl): the therapist acts on request, where the English says they ask for it.

## How it was checked

- One agent per language (ja and ga shared one) read each string against its English and where the app uses it. A second
  set of agents then read every changed line looking for errors: 10 confirmed fixes, all applied. The PR's adversarial
  review found more, including prompts that asked the opposite of Unlike; those are fixed too. Nobody has re-read the
  strings changed after that review, beyond a spot check.
- Script: same keys in the same order, English references unchanged, in the changed strings, placeholders and tags match the
  English (`no_home_board_set` drops its `<br/>` on purpose, since it shows as text), count strings have three forms, every file parses.
- Privacy and legal strings: the reviewers compared old and new, and three changed more than the board word, each
  closer to the English: ru `privacy_sharing_ai` said "exam hints" for "board suggestions", zh `pp_user_data_4_bold`,
  and zh_TW `pp_personal_pre`.

## Follow-ups

- Not every string uses the agreed word: about 740 in German still say "Board" or "Home-Board", about 400 in zh and 450
  in zh_TW say a plain 板, and about 300 in Irish say clár. All are understandable.
- `supervisee_sync_failed` puts the name in the English default text (`services/persistence.js`), so a translation never
  shows it.

## Overlap with #1520

#1520 fixed the messages that showed their count twice, so #1522 was not needed. Its wording of those three messages
moved here, with `%{count}`.

## Consulted

`LEARNINGS.md` "Templates, i18n and modals"; `2026-12-02_ui-board-terms.md`; `2026-12-11_wrong-board-words-de-es-fr.md`.
