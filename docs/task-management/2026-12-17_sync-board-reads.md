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

## Results

(pending)
