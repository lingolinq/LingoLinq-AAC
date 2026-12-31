# Word suggestions wait for a 5.9 MB word list

Branch `traci/fix/word-list-slow-download` from `develop` `39d242dbb`. Follow-up A of #1641 / #1699.

## Cause (confirmed)

- `load` in `app/frontend/app/utils/word_suggestions.js` downloaded `ngrams.arpa.trimmed.10.json` (5,883,342 bytes, not
  compressed) from S3, and every lookup waited for it. `lookup_with_ai` waits for the lookup, so AI words waited too.
  Lookups in other languages also waited, although only English uses the list.
- The request set no timeout, so the `$.ajax` wrapper (`utils/extras.js`) allowed 8 s, then two more attempts of 20 s.
- After the last failure the app kept an empty list until the page was reloaded.

Who meets it, on a device that has not stored the list yet: people with word prediction on (it is off by default), and anyone
on a board with suggestion buttons, which work with prediction off.

**Correction to the #1699 dev check:** "no suggestions until reload" is too strong. Phrases and spelling words still worked
after the failure; next-word suggestions were sparse. That check also used Playwright `route`, which turns off the browser
cache and makes the failure more likely. The comparison below does not use it.

## Fix

- A lookup waits only for a look on the device and, for 0.3 s at most, the spelling words (10 KB). It answers from phrases, spelling words, the
  person's boards and AI until the list arrives.
- The list downloads in the background: one attempt of up to 3 minutes. After a failure, a lookup at least 5 minutes later
  tries again, 3 tries at most while the connection holds. They can run longer than before: 9 minutes in all, against 48 s.
- While the app takes itself to be offline it does not ask for the list, and failures do not count. A lookup made offline
  starts the count again, so no reload is needed after reconnecting. A connection that keeps dropping can therefore ask for
  the list more than 3 times.
- Spelling words that failed to load are asked for again after 30 s. Before, the failure was kept as an empty list until
  reload, and a stalled request could hold every English lookup for up to 48 s.
- When the list arrives it is stored and used from the next lookup. If none of the board's suggestion buttons has a word they
  are filled then; words already on screen do not change by themselves.
- A suggestion button that gets no word forgets its last one (`utils/suggestion_buttons.js`). Its label went blank but
  pressing it still said the earlier word. Rare before; with the list missing most lookups find few words. A picture that
  arrives late no longer brings a dropped word back, and a button with no label of its own goes back to blank.
- Lookups in other languages neither wait for the list nor download it. A board set to show suggestions still starts the
  download when it opens, whatever its language (`utils/edit_manager.js`), as before.
- The closest-spelling step is skipped when no word is being typed. `models/board.js` passes null then, and with no list the
  step failed on it, so suggestion buttons stayed blank. Found in review of this change.
- The stored copy no longer includes the raw response text, which doubled its size.

## Considered

- **Only a longer timeout:** people would wait up to minutes with no suggestions. Rejected.
- **A built-in list of 36 common words until the download lands:** proposed first, dropped in review. The closest-spelling step
  would offer them for anything typed ("polic" gave "you, like, will").
- **No retry after a failure:** one attempt replaces the wrapper's quick repeats, so a short network drop would leave the list
  missing until reload. Kept the limited retry.

## Checked

- `tests/unit/utils/word-suggestions-slow-list-test.js`: 15 tests. Of the first 7, 5 failed on the old code, one (no word in
  progress) failed until its fix was added, and one (a list already on the device) passes on both. Of the 8 added after the
  second review, 6 failed until their fix was added; the other 2 guard behaviour that must not change.
- `tests/unit/models/board-suggestion-buttons-test.js`: 6 tests. 3 fail with `forget_suggestions` turned off; the other 3
  (late pictures, overlapping lookups) failed until their fix was added.
- Old and new builds side by side in Chromium at 110 KB/s, real S3 file, no request interception:

| | Old | New |
|---|---|---|
| First answer | none until 49 s | 0.2 s |
| Attempts | 3, all failed | 1, finished at 53 s |
| List afterwards | empty | in use and stored |

## Not fixed here

- **Installed apps never get the list.** Their address contains `localhost`, which the code takes for a developer's machine;
  the packaged app does not include the file, and S3 does not allow their addresses. They now get answers without waiting for
  it. To give them the list, package it with the apps. Read in code and response headers, not checked on a device.
- **The suggestion bar** does not look again when the list arrives; it uses the list from the next tap or letter.
- In the board-detail view, a suggestion button with a picture of its own does not get it back until the board is redrawn.
- The S3 address has no unit test, because tests run on `localhost`. The browser comparison above covers it.
- Compressing the file on S3 would cut it to about 2.1 MB. That changes production storage.
