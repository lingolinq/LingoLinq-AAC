# User Recordings: how an upload ends, and whose list is shown

Follow-ups from #1700. Branch `traci/fix/recordings-import-followups` from develop 39d242dbb.

## Need review (adversary, 2026-12-30, before any code)

Each follow-up was challenged first, and run in a real browser on a production build with the server stubbed.

| # | Follow-up | Verdict |
|---|---|---|
| 1 | A finished zip import closes whatever dialog is open. A recording being made, or made and not saved, is lost | Fix |
| 2 | After a failed upload, choosing the same file (or a corrected one with the same name) does nothing | Fix, only together with 4 |
| 3 | Moving to another person while a long list loads leaves the first person's recordings on the second person's page. It does not correct itself, the page never names the person, and Edit and Delete act on the wrong person's recordings. The viewer may already see both people | Fix: rare, but small and lasting |
| 4 | A connection lost for about 10 to 17 seconds during an import is reported as a failure, though the server may finish it. Trying again then doubles the recordings | Fix |
| 5 | With two imports running, the first one's end can close the second one's dialog | Dropped: extremely unlikely, only a confusing message |

2 must not ship without 4: today the dead second pick is what stops people doubling an import that only looked failed.

## Facts (all CONFIRMED at 39d242dbb)

- 1: `modal.close('importing-recordings')` (`services/content-grabbers.js:2574`): the argument is a result, not a name.
- 2: nothing clears `#recording_upload`; the picture, sound and video inputs are cleared. A browser sends no `change` event
  for an unchanged choice.
- 3: `controllers/user/recordings.js` `load_recordings` writes every page of results without checking it is still the
  latest load.
- 4: `upload_for_processing` (`content-grabbers.js:396`) gives an import ten minutes of lost contact only when its
  progressor has `trackingImport`, which board imports set and this one does not.

## Fixes, and alternatives rejected

- 1: close only when the import's own dialog is open, as the failure handler already does.
- 2: clear the input when an upload fails. Clearing on every pick was rejected: it would let the same zip be imported
  twice while the first is still running.
- 3: the latest load wins (a token for each load). Comparing the person was rejected: an older reload for the same person
  could still overwrite a newer one.
- 4: set `trackingImport`. A new "lost contact" message was rejected: ten minutes offline is not worth a new translated
  string.

Seen and left out: "Download All Recordings" on the same page has never had a handler. That is a missing feature.

## Result (2026-12-30)

- Before the fixes 8 of the 10 new tests failed; the other 2 guard behaviour that must stay. After: 172 frontend tests
  (sound grabber, content grabbers, batch recording, recordings) pass. No existing test was changed.
- Real browser, production builds before and after, server stubbed:
  - Import finishes while Record Message is open: a recording in progress and an unsaved one were both lost; now both stay.
    The import's own dialog still closes.
  - Same zip chosen again after a failure: nothing happened; now it uploads.
  - Ann's 300 recordings still loading when Ben's page opens: Ben's page ended with Ann's 300; now it only shows Ben's.
  - Connection lost for 30 seconds during an import: "Upload failed"; now waited out and reported as imported. (8 and 14
    seconds recovered before the fix too.)
- Not run: a real import on dev with a dropped connection.
