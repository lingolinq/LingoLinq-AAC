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

- CONFIRMED: a sync reads the whole board table 3 times for one person and once more per supervisee
  (supervisor with 3: 6). The #1371 comment counted 4 for that case (`sync_boards` only); the other 2 are per sync.
- CONFIRMED (desktop CPU): the reads are at most about 4% of a sync (435 ms of 11.8 s with a 43 MB table).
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

- CONFIRMED: with production-shaped boards the reads stay under a quarter of a second per sync, even for the
  supervisor's 6 reads at phone speed: 2% or less of the sync.
- CONFIRMED: only the dev-only shape (pictures inline, about 0.75 MB a board) reaches a second: 1.2 s of a 9.9 s
  repeat sync (12%). A supervisor holding a table like that would do about twice the reads (ASSUMED, not run).
- The first sync's reads are small because the table is still empty when they run.

## Conclusion

The whole-table reads are not where sync time goes: downloads are. Change 1 ("one board read per sync", 1 to 2
days) would save under 0.25 s per sync for production-shaped boards. Recommendation: do not build it; record the
numbers on #1371 and close F9. Reopen only if a device holds boards with pictures inline (the dev shape).
