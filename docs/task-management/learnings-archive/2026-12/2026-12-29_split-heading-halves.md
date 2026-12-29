**Never copy a translated heading half to another key just because the English matches.**
Headings such as "Forgot " + "Password" are two strings, and a good translation puts the words in the target language's order.
The half whose English is "Password" can then correctly say "forgotten". Reusing it for every key with the same English put
"forgotten" on the French and German password field. When making a term consistent across keys, skip keys that end in `_prefix`,
`_highlight` or `_suffix`, and afterwards compare each one with the standalone keys that share its English.

**A rule such as "consent wording is not changed" needs a check on the English text, not only a list of key names.**
`allow_publishing` and `product_improvement_opt_in` slipped through a filter on key names. See
`docs/task-management/2026-12-24_live-locales-cleanup.md`.
