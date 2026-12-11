# 2026-12-11: messages that show their count twice

Follow-up from #1518. Branch: `traci/fix/count-shown-twice`, off `develop` at `5784dfe09`.

## Fault

Three sentences used `%{count}` and were passed `count`: `boards_filter_truncated_hint`, `too_many_labels_message` and
`reveal_all_done`. `count` is special: `i18n.t` puts the number in front of the string and, in English, makes the
string plural. English read "50 Showing the first 50 matches. Keep typing to narrow results.s", and the same text with
an extra "s" was written into `en.json` by `i18n_generator.rb`, then machine translated.

## Fix

- The callers pass `num`, the name other sentences use.
- The three strings are one plain sentence in all 13 locale files. Several said something else and were rewritten
  ("hidden buttons of 5 revealed"). The Arabic lines are not among those #1392 and #1393 change.

## Consulted

`LEARNINGS.md` "Templates, i18n and modals"; `2026-12-11_wrong-board-words-de-es-fr.md`.

## Verification

- `spec/lib/locale_count_placeholder_spec.rb`: 14 examples, all red before the fix and green after.
- `spec/lib/lingo_linq/ai_disclosure_surfaces_spec.rb` (reads every locale file): green.
- Not run: the Ember suite, or the messages in the running app. No native speaker has read the new translations.
