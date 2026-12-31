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

- A lookup waits only for the spelling words (10 KB) and a look on the device. It answers from phrases, spelling words, the
  person's boards and AI until the list arrives.
- The list downloads in the background: one attempt of up to 3 minutes. After a failure, a lookup at least 5 minutes later
  tries again, 3 tries at most per page load. That is no more downloads than before.
- When the list arrives it is stored and used from the next lookup. The words on screen do not change by themselves.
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

- `tests/unit/utils/word-suggestions-slow-list-test.js`: 7 tests. Against the old code, 5 of the first 6 failed; the
  sixth (a list already on the device) passes on both. The seventh (no word in progress) failed until its fix was added.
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
- **With an empty sentence** there are no suggestions until the first lookup after the list arrives. A board's suggestion
  buttons therefore start blank on a first visit and fill at the next word; before, they filled when the list landed.
- Compressing the file on S3 would cut it to about 2.1 MB. That changes production storage.
