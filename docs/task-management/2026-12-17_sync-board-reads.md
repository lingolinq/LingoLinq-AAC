# F9: whole board-table reads during a sync (measurement first)

Branch `traci/perf/sync-board-reads`, from develop 4b52db290. Findings: #1371 comment 7280514965 (2026-11-29).

## Question

`services/persistence.js` `sync_boards` reads the whole board table (`storage.find_all('board')`) once per synced
user, and `utils/board_revocation.js` `local_boards` reads it again. Before building "one board read per sync"
(change 1 in the findings), measure whether these reads are where the sync time goes. Unverified so far.

## Method

`e2e/sync-measure.spec.js` gains `E2E_MEASURE_READS`: in the page it wraps `lingoLinqExtras.storage.find_all`
(calls, total ms, slowest ms, rows, by table) and `persistence.sync_boards` (calls, total ms, which includes the
network), and records them as `reads` on each JSON line, with the board table's row count and size after the sync.
The wrappers only time; every call passes through.

Setup: `lingolinq-e2e-f9`, a copy of the private local `lingolinq-e2e-traci-offline` (it already held the
`sync-measure.rb` seed: 19 `sync_m_*` users), migrated to develop (2 pending: 20261108120000, 20261212120000).
The original database was not changed. Production build of this branch, server on 5077, blank upload settings.

Limits: Playwright runs the browser build, so the reads are IndexedDB. The installed apps read SQLite
(`dbman.js`), which this harness cannot time.

## Results (2026-12-17, full link speed, IndexedDB)

"Repeat" is a second sync straight after the first, nothing changed. Times are from the in-page wrappers.

| Shape | Browser | Board table | Whole-table reads per sync | Time in them | Whole sync |
|---|---|---|---|---|---|
| supervisor (3 supervisees) | desktop Chrome | 33 rows, 0.4 MB | 6 | 23 ms / 33 ms | 33.5 s / 11.1 s |
| big (pictures inline) | desktop Chrome | 58 rows, 43 MB | 4 / 3 | 10 ms / 435 ms (slowest 151) | 15.7 s / 11.8 s |
| big | Pixel 7 profile | 58 rows, 43 MB | 3 | 129 ms / 369 ms (slowest 141) | 15.6 s / 9.6 s |
| core (production shape) | desktop Chrome | 62 rows, 0.9 MB | 3 | 12 ms / 25 ms | 82.5 s / 11.1 s |
| core | Pixel 7 profile | 62 rows, 0.9 MB | 3 | 23 ms / 29 ms | 160.6 s / 9.6 s |

- CONFIRMED: through `storage.find_all`, a sync reads the whole board table 3 times for one person and once more per
  supervisee (supervisor with 3: 6). The #1371 comment counted 4 for that case (`sync_boards` only).
  Corrected by the review below: this UNDERCOUNTS. The changed-record check (`storage_find_changed`,
  `utils/capabilities.js:2170-2193`, every sync for the main user, `services/persistence.js:2259-2261`) calls
  `dbman.find_all` directly, a full scan the wrapper does not see.
- CONFIRMED (desktop CPU), as a minimum: the timed reads are about 4% of a sync (435 ms of 11.8 s with a 43 MB
  table). The changed-record scan is not timed (above), so the true share is higher.
  A first sync's time is downloads.
- NOT MEASURED: a phone CPU. The Pixel 7 profile is screen size only, no CPU limit. The emulator run
  (`measure-android-emulator`, big + supervisor) lost its connection to the emulator's Chrome at once ("Channel
  closed", empty trace), waited out the 1 h limit, and the emulator (`ll_trace`, up 3 days, not started by this
  session) was no longer running afterwards. Whether this run stopped it is not known.
- NOT MEASURABLE HERE: SQLite on the installed apps.

## Phone-speed run (2026-12-17, `E2E_MEASURE_CPU=6`, Pixel 7 profile, full link speed)

Chrome's CPU throttling at 6x stands in for a mid-range phone (the emulator was not available, above).

| Shape | Board table | Reads per sync | Time in them (first / repeat) | Whole sync (first / repeat) |
|---|---|---|---|---|
| big (pictures inline) | 58 rows, 43 MB | 3 | 7 ms / 1,167 ms (slowest 665) | 15.7 s / 9.9 s |
| supervisor (3 supervisees) | 33 rows, 0.4 MB | 6 | 119 ms / 239 ms | 71.8 s / 14.8 s |
| core (production shape) | 62 rows, 0.9 MB | 3 | 69 ms / 64 ms | 188 s / 10.3 s |

- CONFIRMED, as a minimum: with production-shaped boards the timed reads stay under a quarter of a second per
  sync, even for the supervisor's 6 reads at phone speed: 2% or less of the sync. The untimed changed-record scan
  comes on top.
- CONFIRMED: only the dev-only shape (pictures inline, about 0.75 MB a board) reaches a second: 1.2 s of a 9.9 s
  repeat sync (12%), with one read missing; the recheck with the fix gives 1,665 ms of 10.0 s (17%, below). A supervisor holding a table like that would do about twice the reads (ASSUMED, not run).
- The first sync's reads are small because the table is still empty when they run.

## Conclusion (first draft, withdrawn after review)

The first draft said: not where sync time goes, do not build, close F9. That was too strong (review below).

## Adversarial review (2026-12-17) and corrected conclusion

Posted on #1587 (comment 7831731460). Verified myself:
1. F9 came from the installed app, which uses SQLite (`utils/dbman.js:661-663`). `2026-10-30_sync-bounded-reads.md`
   read a 153.7 MB board table in 107 s on the emulator (lines 21, 291-293): about 700 ms per MB. Browser rates
   from the rows above (big uses its 2 completed reads, item 3):
   - same speed (unthrottled; the emulator ran on a dev host, its CPU architecture not recorded): core 8.8 to 10 ms
     per MB, big 2.8 to 3.5 ms per MB, so SQLite is about 70 to 250 times slower;
   - 6x throttled, the phone stand-in: core 22.5 ms per MB, big 13.5 ms per MB, so about 30 to 50 times.
   Estimated, not measured: one whole read of a 183-board production account (about 4 MB) takes about 2 to 3 s
   there, and a sync does 3 or more.
2. The wrapper misses the changed-record full scan (above).
3. Reads still running when a sync ends are dropped: `takeReads` replaces the counters while the background
   `local_boards` read (`board_revocation.js`, after `finish_sync`) is in flight. Raw rows: the 6x big repeat has 3
   calls but 116 rows (2 x 58). So the 43 MB figures are low by about one read.
Not verified (reviewer's estimates): a supervisor of 10 core-sized supervisees, 3 to 4.6 s per sync in Chromium at
6x; repeat-sync time is mostly the fixed 1.5 s pauses between steps, so percentages mislead; 6x throttling slows
the main thread only and long tasks (UI blocking) were not measured.

Corrected conclusion: in the browser (IndexedDB), with one person or a small supervisor and production-shaped
boards, the reads cost a quarter of a second or less per sync. That does not cover the installed apps (SQLite),
where the earlier rate puts each read at about 2 to 3 s (estimated), nor large caseloads. F9 stays OPEN. Next step: time the reads
on the installed app (`dbman.js` `log_timing` with `capabilities.log_events`) and run the `caseload` shape.

## Senior-dev review (2026-12-17, #1587 comment 7831918890): approve with comments

Fixed: the SQLite gap was first written as "roughly 100x" with no CPU basis, and the 2 s per production read is an
estimate. A first correction ("20 to 40 times", from the 4 MB batch limit) was itself wrong; the adversarial review of
the fixes recomputed it from the measured 153.7 MB in 107 s: item 1 above now gives both comparisons. `E2E_MEASURE_CPU` now
rejects a value that is not a number of 1 or more and the header says Chromium only; `takeReads` returns
`{lost: true}` when a reload removed the wrappers; and it now waits for reads still running before it takes the
counts (Codex P2 on #1587), so the end-of-sync read is no longer dropped. Rows recorded before this change lack it.
Checked 2026-12-18 (big, 6x, Pixel 7 profile): the repeat sync now has 3 calls and 174 rows (3 x 58; before: 116),
and its reads take 1,665 ms of a 10.0 s sync (before: 1,167 ms with one read missing).
