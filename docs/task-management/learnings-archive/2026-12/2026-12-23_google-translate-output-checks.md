**Google Translate can return Markdown for HTML, and its word for "board" changes from sentence to sentence.**
Haitian Creole came back with `**text**` where the English had `<strong>`, on most of the terms page, and short
two-line labels lost their `<br>`. The task's own placeholder check does not look at tags, so compare tags with
`en.json` after every run. A chosen-word table only covers strings that are the risky word alone. Inside sentences,
"board" became forum, council or notice board in 6 to 47% of strings in four of six languages, so count the words used
for a core term before shipping a language. See `docs/translations/ui-word-choices.csv`.

**Have a second model read every string, not only the ones with known risky words.** 20 to 34% of Google's strings
needed a change. The worst were one-word labels nobody would call risky ("Terms" became a hatchet in Korean), and about
a quarter of the longer sentences had a real problem too. Ask for wrong meanings only, and check each finding against
the code: the second model also gets context wrong ("Blocked Cells" are phone numbers). Google also drops leading and
trailing spaces, which glues joined labels together, so compare those with `en.json`.
