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
