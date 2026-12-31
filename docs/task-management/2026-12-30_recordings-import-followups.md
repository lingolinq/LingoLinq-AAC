# User Recordings: how an upload ends, and whose list is shown

Follow-ups from #1700. Branch `traci/fix/recordings-import-followups` from develop 39d242dbb.

## Need review (adversary, 2026-12-30, before any code)

Each follow-up was challenged first, and run in a real browser on a production build with the server stubbed.

| # | Follow-up | Verdict |
|---|---|---|
| 1 | A finished zip import closes whatever dialog is open. A recording being made, or made and not saved, is lost | Fix |
| 2 | After a failed upload, choosing the same file (or a corrected one with the same name) does nothing | Fix, only together with 4 |
| 3 | Moving to another person while a long list loads leaves the first person's recordings on the second person's page. It does not correct itself, and the page never names the person. The viewer may already see both people | Fix: rare, but small and lasting |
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

Seen and left out, each needing its own work:
- "Download All Recordings" on the same page has never had a handler. That is a missing feature.
- Edit and Delete on the same page show nothing: `edit-sound` and `confirm-delete-sound` have no branch in
  `components/modal-container.hbs`. The app still counts the dialog as open, and Escape does not clear it, until the
  person leaves the page. That can keep switch scanning from restarting (from reading, not run). (The need review said they act on the wrong person's
  recordings; the code review showed they never open.)
- "Import Session(s)" on the User Logs page does nothing when a file is chosen: `content-grabbers.js` needs
  `log_controller`, which nothing sets.

## Result (2026-12-30)

- Before the fixes 8 of the first 10 new tests failed; the other 2 guard behaviour that must stay. After: 172 frontend tests
  (sound grabber, content grabbers, batch recording, recordings) pass. No existing test was changed.
- Real browser, production builds before and after, server stubbed:
  - Import finishes while Record Message is open: a recording in progress and an unsaved one were both lost; now both stay.
    The import's own dialog still closes.
  - Same zip chosen again after a failure: nothing happened; now it uploads.
  - Ann's 300 recordings still loading when Ben's page opens: Ben's page ended with Ann's 300; now it only shows Ben's.
  - Connection lost for 30 seconds during an import: "Upload failed"; now waited out and reported as imported. (8 and 14
    seconds recovered before the fix too.)
- Not run: a real import on dev with a dropped connection.

## Code review (adversary, 2026-12-30, head a8645fb79): ship with changes

The four fixes held against 13 deliberate breaks and a browser run of the old and new builds. Taken:
- The new page tests waited on timers left by other tests, so they depended on run order. They now wait only on their own
  loads, in plain QUnit, with one more test (the current list's own error is shown).
- A finished log import made the same mistake as fix 1 (`models/log.js`) and could close a note being typed. Same root
  cause, so it is fixed here, with a test. The dialog's name there is `modals/importing-logs`.
- The false statement about Edit and Delete above.

A refused progress check now takes about 33 seconds to be reported, up from about 12. Accepted. A failed job is still
reported at the next check.

Final run: 175 frontend tests pass (the set above plus the log import), also in the shuffled orders that failed before.

## Second code review (adversary, 2026-12-30, head 3b962df2d): ship with changes, and senior-dev pass: approve with comments

- The log import fix did not save the note on the User Logs page: a manual log makes one log, so that page then opened it,
  and every route change closes the open dialog (`services/app-state.js:749`). `controllers/user/logs.js` now stays on the
  page while a dialog is open, refreshes the list and says the import finished. With nothing open it still opens the log. The other caller
  (`Log.manual_log`) does not change page and needed nothing more.
- Senior-dev points checked: `save_sound_for_page` runs only for the page's own upload, so a failed Record Message cannot
  clear the file choice.

After this: 189 frontend tests pass (the set above plus the User Logs page), and the browser run that lost the note now keeps it.

## Third review (adversary, 2026-12-31, head 81847a324, the User Logs fix only): ship

- Browser, production build: one imported log with nothing else open still opens that log; with a note open, the page stays
  and the note is kept.
- Taken: the new test could not tell "any dialog open" from "the import's own dialog open". It now can, and fails when the
  guard names one dialog.
