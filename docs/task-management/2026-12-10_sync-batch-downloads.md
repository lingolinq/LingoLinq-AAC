# Sync: download boards in groups past 100 (measured first, then not built)

Started 2026-12-10. Branch `traci/fix/sync-batch-downloads` from develop 69e38e10a. Re-scoped PR 1 of the download
queue work (`2026-12-06_shared-board-download-queue.md` on `traci/feat/shared-board-download-queue`).

## The idea
With 100 or more boards to download, `sync_boards` skips the 25-board groups (`services/persistence.js:2945`) and
fetches one board at a time per walker (6 on phones, 10 on desktop). Proposal: keep grouping, one group at a time.

## Measured before building (2026-12-10): groups are not meaningfully faster
Local server pinned to one CPU, 2 workers x 5 threads (production's sizes), 100 ms added per request, private database
`lingolinq-e2e-batches`, median of 3. Script kept outside the repo (`batch-measure/bench.mjs`).
| | production shape (61 boards) | inline-picture shape (57 boards, 43 MB) |
|---|---|---|
| one by one, 6 at once (phones today, 100+) | 1.9 s | 2.6 s |
| one by one, 10 at once (desktop today, 100+) | 1.5 s | 2.5 s |
| groups of 25, one at a time (the proposal) | 1.7 s | 1.9 s |
| groups of 25, 3 at once | 1.3 s | 1.5 s |
Limits: a fast laptop, requests only (no app, no device writes), and development mode.

## What sets the sync's time: pictures
The #1371 before-numbers (`2026-11-20_sync-proposal-implementation.md`, "0.2 before-numbers"): the same 61-board
shape takes 151 s on desktop and 450 s on Android Chrome with no link limit, for 2,104 pictures. Board downloads
measure about 2 s here. `store_url` runs 3 picture downloads at once on desktop, 2 on mobile, 1 on Android
(`max_watchers`, `services/persistence.js`). That log already named Android's limit as a lever (plan item 1.3).

## Recommendation (waiting on Traci)
Do not build the group change. Next sync PR: plan item 1.3, more picture downloads at once. Test first with the #1371
harness at several limits. The installed Android app passes pictures over the native bridge, so its limit needs a real
device or emulator measurement; Android Chrome, iOS and desktop do not wait on that. Then 1.8 (pictures fetched twice
on a first sign-in).

## Pictures at once: measured (2026-12-10 and 11)

Harness: `e2e/sync-measure.spec.js`, shape core (62 boards, 2,104 pictures), production build of develop 69e38e10a with
a temporary switch for `max_watchers` (not committed; patch and raw rows kept outside the repo). First sync, seconds:
| At once | Android Chrome, 50 ms round trip | Desktop, 50 ms | Android Chrome, 200 ms |
|---|---|---|---|
| 1 | 137, 141, 137 | | 453 |
| 3 | 48, 50, 47 | 49, 59 | 156 |
| 4 | 34, 33, 34, 33 | | |
| 6 | 23 to 31 | 23, 25, 25 | |
0.8 Mbps link, Android Chrome: 739 (1), 733 (3), 733 (6), all pictures saved: bandwidth sets the time. That run moved
73 MB for about 37 MB of pictures: the page's warm-up and the sync each fetched every picture (plan item 1.8).
Runs at 1, 3 and 4 saved every picture. Limits: Playwright's phone profiles on this computer, not a phone; the
harness's delay applies to every picture, which favours more at once; several runs shared the machine.

## Failures at 6 are a file-name clash (CONFIRMED)

At 6, most syncs missed 1 to 5 pictures (the next sync saved them). The error is the file write's own error event.
`store_url_now` names a picture's file by the URL's character sum plus the first 20 characters of its file name
(`services/persistence.js`, `local_system_filename`), so `...folder-38-23.png` and `...folder-38-32.png` get one file;
saved at the same moment, one write fails, and at any limit the later picture replaces the earlier on the device.
- Proof, same build, 12 syncs each at 6: today's naming 10 of 12 with failures; 80 characters instead of 20, 0 of 12.
- Real data: 0 clashes among 20,125 picture URLs in the local dev database (uploads have unique names). Library symbol
  URLs were thinly sampled (62), so a real clash, which would show the WRONG PICTURE offline, is not ruled out there.
- Correction: an earlier "unique names" run (unique.jsonl) served the previous build, because `rake extras:assert_js`
  must be run after EVERY Ember build (it copies frontend.js into app/assets/javascripts). Its rows are today's naming.
  Check that the served script contains the change before trusting a run.

## Recommendation (waiting on Traci)
One PR: (1) a file name that is unique per URL for newly saved pictures; (2) desktop 3 to 6; Android in a browser 1 to
3. Unchanged until measured on a device or emulator: the installed Android app (1) and iPhone and iPad (2). Then 1.8.
