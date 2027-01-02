## Do not hold an answer for a large download (2026-12-30)

- The `$.ajax` wrapper (`utils/extras.js`) gives a GET 8 seconds, then repeats it twice with 20 seconds each. A file of
  several MB needs its own `timeout`. `timeout` alone is still repeated twice; `attempt: 3` makes it a single attempt.
- When a large file only improves an answer, answer without it and let it arrive in the background. When it arrives, drop any
  remembered answer that was made without it (`last_scope_key` in `utils/word_suggestions.js`).
- Do not store the empty result of a failed download as if it were the data: nothing asks again until a reload.
- A limit on tries must not count failures made while offline, or reconnecting does not bring the feature back.
- Clearing a button's label is not clearing the button. Suggestion buttons say what is in the board's `suggestion_lookups`, so
  a lookup with fewer words than buttons must remove the rest there too.
- To test a slow connection, use Chrome's network throttling (`Network.emulateNetworkConditions`). Playwright's `route` turns
  off the browser cache, so an interrupted download cannot resume and fails more often than it would for a person.

See [word list slow download](../../2026-12-30_word-list-slow-download.md).
