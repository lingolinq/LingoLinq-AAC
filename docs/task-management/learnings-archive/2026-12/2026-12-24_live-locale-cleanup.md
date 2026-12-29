## 2026-12-24: What a full read of the old locale files found

- **A translated instruction can ask for a word the code refuses.** `confirm_remove_org` told people in several
  languages to type the translated word, but `components/confirm-org-action.js` compares with the English `confirmed`,
  so deleting an organization could not be confirmed. Keep any typed word in English, or compare with the translated one.
- **Edge spaces get lost in every language.** Fragments such as `"Use "` and `" by "` lost their space in about 100 strings per
  file and ran into the next word. Compare leading and trailing spaces with `en.json`, not only placeholders. Chinese and
  Japanese need the space only next to Latin text or ASCII punctuation.
- **When the English changes, the translation goes stale silently.** 300 to 370 strings per file recorded an older English after
  ` [[ `, and many still said the old thing (settings hints, plan limits, "meets WCAG" for "working to meet WCAG"). The
  recorded English is the only trace, so list strings where it differs from `en.json` after any English rewrite.
- **A literal `n` where a line break belongs.** `inflection_overrides_examples` and `board_keys_examples` lost their line
  breaks in `en.json` itself (`URLSnone per line`), so every translation inherited the garble. The English shows
  correctly only because the app uses the text in the code.
- **Give a second model the older-English marker and the meanings, and ask for wrong meanings only.** It found 1,400 to 2,500
  per language, and at most 3 per language were rejected. Send your own rewordings back once: it questioned 4 to 20 per language.

See [task log](../../2026-12-24_live-locales-cleanup.md).
