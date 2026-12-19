# F9, part 2: board-table reads on the installed app (SQLite) and the caseload shape

Measured on a local branch from develop b26df3eac (#1587 merged), since removed. This log and its lessons ship on
`traci/docs/f9-installed-app-findings`.

**Outcome (2026-12-18): F9 closed, change 1 not kept.** Traci's decision after the re-measure below: change 1 reads less
but did not shorten the sync on the measured data, it helps no one-person sync, and no tester has a large caseload
yet. The small test table could not show a saving: a whole read of it and a keyed read are both two statements
(re-measure section). Where the time goes is inferred, not measured (bridge queue or main thread). Its saving on a
real caseload table is a one-point linear estimate (12 to 18 s for 10 supervisees of about 1 MB each), which this
log's own numbers put in doubt (Conclusion). Revisit by measuring a large caseload on the emulator, with a picture host that
answers, when a real supervisor with one is coming. The code was not kept (Traci, 2026-12-18): its design, tests and mutations are in
"Change 1" below, enough to rebuild it. Part 1, with the browser
results: [2026-12-17_sync-board-reads.md](./2026-12-17_sync-board-reads.md). Findings: #1371 comment 7280514965.

## Question

A sync reads the device's whole board table several times (`storage.find_all('board')` once per synced user, once
in `local_boards`, plus the direct scan in `storage_find_changed`). The browser (IndexedDB) cost is a quarter of a
second or less per sync with production-shaped boards. F9 came from the installed app, which reads SQLite. Is the
cost there large enough to build "one board read per sync" (change 1)?

## Learnings consulted

- `learnings-archive/2026-12.md`, "2026-12-17: F9, whole-table board reads": measure on the platform the item came
  from; time at the lowest shared layer and wait for pending calls; a Pixel 7 profile is screen size, not speed;
  the e2e server takes its keys from the seed recipe, not the main `.env`.
- `learnings-archive/2026-11.md`, "2026-11-08: offline save paths": the SQLite bridge runs one statement at a time.
- `learnings-archive/2026-12.md`: IndexedDB and the SQLite bridge answer in the order asked.

## What is known before starting

- CONFIRMED `app/frontend/app/utils/dbman.js:31-46`: `log_timing` wraps dbman calls and prints the elapsed ms with
  `console.debug` only when `capabilities.log_events` is true; `find_all_internal` uses it (`:287`), which covers
  both the `storage.find_all` route and the direct scan in `storage_find_changed`.
- CONFIRMED (grep of `app/frontend/app`, 2026-12-18): nothing assigns `capabilities.log_events`, so it has to be set
  by hand in the WebView console.
- MEASURED 2026-10-30 (`2026-10-30_sync-bounded-reads.md:291-293`): one 153.7 MB board-table read took 107 s on
  the emulator (51 batches): about 700 ms per MB. That table was pictures inline (dev and staging shape).
- ESTIMATED from that rate, not measured: a production-shaped table of about 4 MB would take 2 to 3 s per read.
- The 2026-10-30 AVD (`ll_api35_phone`) no longer exists; `ll_alert` and `ll_trace` do.

## Plan

1. Production build of this branch (no app change), Rails on 5077 against `lingolinq-e2e-f9`.
2. Browser caseload run (`E2E_MEASURE_READS=1 E2E_MEASURE_SHAPES=caseload`), unthrottled and at `E2E_MEASURE_CPU=6`.
3. Installed app: package this build into `lingolinq_mobile` with `LINGOLINQ_API_HOST=http://localhost:5077`,
   reach the host through `adb reverse tcp:5077 tcp:5077`, debug APK with `adb install -r`, sign in as a
   production-shaped seed user (`sync_m_core`, then the caseload supervisor), set `log_events` from
   `chrome://inspect`, sync twice, and read the `find_all board` lines from logcat or the console.
4. Every rate computed from a measured size and time; each number labelled measured or estimated.

## Browser caseload (2026-12-18, IndexedDB, measure-android-chrome, full link speed)

Production build of b26df3eac plus this log (no app change), server on 5077, `lingolinq-e2e-f9`. Times from the
spec's in-page wrappers (`storage.find_all`; the direct changed-record scan is not in them).

| CPU | Run | Board table | Whole-table board reads | Time in them (slowest) | Whole sync |
|---|---|---|---|---|---|
| 1x | first | 44 rows, 0.31 MB | 12 | 16 ms (2) | 48.8 s |
| 1x | repeat | 44 rows, 0.31 MB | 13 | 54 ms (9) | 11.0 s |
| 6x | first | 44 rows, 0.31 MB | 12 | 419 ms (282) | 61.7 s |
| 6x | repeat | 44 rows, 0.31 MB | 13 | 1,954 ms (296) | 12.6 s |

- MEASURED: at 6x the caseload repeat sync spends 1,954 ms of 12.6 s (15%) in whole-board reads, against 64 ms for
  core (0.9 MB, 3 reads) on 12-17. Per MB that is not comparable: these are wall times, and the supervisee syncs
  run side by side, so each read's time includes waiting behind other main-thread work. The cost grows with the
  number of reads more than with the table's size.
- OBSERVED, not explained: `sync_boards` ran 11 times, though the database links all 12 supervisees to
  `sync_m_caseload` (`user_links` record `User:1_118`, 12 rows). Supervisor plus 12 would be 13.
- Both runs: status succeeded, 0 failed, no warnings, 44 boards on the device.

## Installed app (Android emulator, SQLite)

Setup: AVD `ll_alert` (API 35, x86_64, 4 cores, 2 GB, booted `-read-only` so its saved state is not changed),
host 24 cores with KVM. An emulator on this host is not a phone: these are emulator numbers. The shell is a
detached worktree of `lingolinq_mobile` (90b04fd) at `../lingolinq_mobile-f9`, packaged with
`LINGOLINQ_ROOT=<this worktree> LINGOLINQ_API_HOST=http://localhost:5077 bin/package_from_lingolinq` from the
dev server's own Sprockets bundle (the same build the browser runs used), `npx cap sync android`,
`./gradlew assembleDebug` (JDK 21 at `~/android-tools/jdk-21.0.13+9`), `adb install -r`, `adb reverse tcp:5077
tcp:5077`. The page is driven over the WebView's DevTools socket (`adb forward` to
`webview_devtools_remote_<pid>`, Node 22's WebSocket, `Runtime.evaluate`), not Playwright. In the page,
`capabilities.dbman.find_all_internal` is wrapped (the shared layer under `storage.find_all` and the changed-record
scan): store, index, ms, rows per call. A sync is started and awaited as the spec does (`persistence.sync('self',
true)`). Pictures point at the e2e picture host, which nothing answers here, so their downloads fail; that adds
sync time but no board reads.

Driver, for a rerun (the scripts were scratch files, not committed). `node cdp.js <port> <file>`: fetch
`http://127.0.0.1:<port>/json`, take the `page` target, open its `webSocketDebuggerUrl` with Node 22's global
`WebSocket`, send `Runtime.evaluate` with `{expression, awaitPromise: true, returnByValue: true}`, print the value.
The wrapper evaluated once per page load:

```js
const d = window.capabilities.dbman, f9 = window.__f9 = { calls: [], pending: 0 };
const orig = d.find_all_internal;
d.find_all_internal = function(store, index, key, success, error) {
  const t0 = performance.now(), rec = { store, index: index || null, keyed: !!(key && key.length), at: Math.round(t0) };
  const finish = (x) => { rec.ms = Math.round(performance.now() - t0); Object.assign(rec, x); f9.pending--; f9.calls.push(rec); };
  f9.pending++;
  return orig.call(this, store, index, key,
    function(list) { finish({ rows: (list || []).length }); return success.apply(this, arguments); },
    function() { finish({ err: true }); return error && error.apply(this, arguments); });
};
```

A sync: reset `f9.calls`, call `persistence.sync('self', true)`, poll until `persistence.get('syncing')` is false
and `sync_status` is not `syncing`, then wait for `f9.pending` to reach 0. "Elapsed time with a full board read
running" is the union of the `[at, at + ms]` intervals of the whole-table board calls. Table size:
`capabilities.dbman.db.executeSql('SELECT count(*) AS n, sum(length(data)) AS chars FROM board', [], ok, fail)`.
A rerun also needs a picture host that answers: failed pictures add retry load and stop the end-of-sync settle read.

Signing in starts a sync on its own on the installed app (seen twice): the first measured "sync" waited behind it,
so the reads below are from syncs started after the device already held the user's boards.

### `sync_m_core` (production shape), emulator SQLite

Board table after the first sync: 62 rows, 1,009,017 characters of `data` (MEASURED, `SELECT count(*),
sum(length(data)) FROM board`). Rates below take 1 character as 1 byte, so "MB" means millions of characters.

| Sync | Full board-table reads (ms each) | Total | Whole sync | Step timeouts |
|---|---|---|---|---|
| after the sign-in sync | 121, 113 (`storage.find_all`), 135 (changed scan) | 369 ms | (included the sign-in sync) | none |
| repeat | 162, 143 (`storage.find_all`), 141 (changed scan) | 446 ms | 894.8 s | none |

- MEASURED: one full read of a 1.0 MB production-shaped board table takes 113 to 162 ms on the emulator's SQLite
  path: 112 to 161 ms per MB (each time divided by 1.009 MB). The changed-record scan is a full read on SQLite too
  (`find_all('board', 'changed', true)` has no WHERE: `dbman.js:335-366` only adds one for `id` or `key`).
- MEASURED: 3 full reads per sync for one person here (2 through `storage.find_all`, 1 changed scan). These runs
  had picture errors; a clean sync adds the end-of-sync `settle` read (Change 1, red run), so 4.
- The whole sync is long because every picture download fails (61 boards report an error), so its share of the sync
  is not meaningful here; the absolute time is what counts.
- Comparison with the 2026-10-30 rate: 153.7 MB in 107 s is 696 ms per MB, 4.3 to 6.2 times this rate. That table
  was pictures inline, read in 51 batches of up to 4 MB, on another AVD. The October estimate for a production-sized
  table (2 to 3 s a read) used that rate; with today's rate a 4 MB table would take about 0.45 to 0.65 s a read
  (ESTIMATED by linear scaling from 112 to 161 ms per MB, not measured).
- Comparison with the browser: core at 6x on 12-17 was 64 ms for 3 reads of 0.9 MB, about 24 ms per MB (computed
  from that log's table). The emulator rate is about 5 to 7 times that. Approximate: the 12-17 table is the same
  62 boards, and its "0.9 MB" may be the same data counted in another unit.

### `sync_m_caseload` (supervisor of 12 small supervisees), emulator SQLite

Board table: 44 rows, 333,130 characters (MEASURED). App data cleared (`pm clear`) before signing in; the sign-in
sync was waited out (317 s), then two repeat syncs.

| Sync | Full board-table reads (ms each) | Sum of read times | Elapsed time with a full board read running | Whole sync |
|---|---|---|---|---|
| repeat 1 | 212, 182, 178 (scan), then 10 of 3,779 to 4,062 | 40,032 ms | not captured | 293.7 s |
| repeat 2 | 193, 216, 209 (scan), then 10 of 2,738 to 3,026 | 30,066 ms | 4,836 ms | 368.1 s |

- MEASURED (repeat 2 timeline): the main user's two reads and the changed scan take about 200 ms each, as one read
  of this table should. Then the 10 supervisee syncs start their reads within 1.25 s of each other (7.6 s to 8.8 s
  into the sync) and each takes 2.7 to 3.0 s. (Why they wait is INFERRED, not measured: the bridge's one-at-a-time
  queue or the main thread; see the re-measure.) Together the ten span about 4.2 s, more than ten reads one
  after another would take (about 2 s at 200 ms each). Counting all full board reads, 4.8 s of the sync's elapsed
  time had one running.
- MEASURED: no step timed out and no warnings; 43 errors are the pictures nothing answers.
- CONFIRMED, explains the 11 `sync_boards` calls in the browser: `lib/json_api/user.rb:270` sends at most 10
  supervisees (`supervisees[0, 10]`), and `sync_supervisees` (`services/persistence.js:2594`) works from that list.
  Logcat shows only `sync_m_case_01` to `_10` synced. So the supervisee reads are capped at 10 per sync. It also
  means supervisees 11 and 12 were not synced at all: a separate question from F9 (follow-up below).
- CONFIRMED, limits: `sync_boards` has no time limit of its own. The 30 s limits (`time_promise`) wrap other steps,
  among them `syncing changed` (`:2260`, which holds the changed scan) and each `syncing board:` lookup (`:3100`).
  ASSUMED, not tested: a board lookup queued on the bridge behind ten overlapping full reads waits for them, so with
  larger tables that wait could approach its limit.
- ESTIMATED, not measured: a real caseload's table holds every supervisee's boards. With 10 production-shaped
  supervisees of about 1 MB each, the table is about 11 MB; at 112 to 161 ms per MB one read is about 1.2 to 1.8 s,
  and 14 full reads (a clean sync: 3, plus 1 per supervisee, plus the changed scan) would add up to about 17 to 25 s
  of bridge time per sync if their cost scales with size. A one-point linear estimate, and this log's numbers doubt
  it: a lone read of the 0.33 MB caseload table took 178 to 216 ms (535 to 650 ms per MB), against 112 to 161 ms per
  MB for the 1.0 MB core table, so fixed costs dominate at these sizes and the large-table cost could be off either
  way.

## Conclusion

- One person, production-shaped boards: 3 full reads of about 150 ms each on the emulator (MEASURED), under half a
  second per sync. (Written before change 1 was designed; superseded by the Outcome: change 1 keeps the first read
  whole, so it saves nothing for one person.)
- A supervisor: one full read per synced supervisee (up to 10) plus 3, and on the installed app they wait on the
  bridge. With a small 0.33 MB table that is already 4.8 s of the sync (MEASURED), and it grows with the table
  (ESTIMATED above). (Superseded: the re-measure showed the wait is not the reads' size; change 1 still leaves 4
  whole reads in a clean sync, not one.)
- The October estimate (2 to 3 s per read for 4 MB) was about 4 to 6 times too high for production-shaped boards:
  its rate came from inline-picture boards.
- Limits: an emulator on a 24-core host, not a phone; pictures failing throughout; the caseload supervisees are
  small (3 boards each). Not measured: a phone, a large caseload table.

Decision for Traci: build change 1 for the supervisor case (with `/fix-proposal`: sync and offline), or close F9
with these numbers.

## Change 1: fact sheet (2026-12-18, Traci asked to finish F9)

- (a) Where the value is read. CONFIRMED: the read that multiplies is `sync_boards`' `find_all('board')`
  (`app/frontend/app/services/persistence.js:2904`), once per synced user (root, then each supervisee). Its list is
  used only by `note_device_boards` (`:2904`) and the revision loop (`:2916-2938`), which looks only at rows whose
  `data.id` is in that user's `fresh_revisions`. The other reads are already once per sync: `local_boards` through
  `state.local` (`utils/board_revocation.js:171`), the `:3005` read (skipped once `sync_progress.device_boards` is
  set), and the changed scan. The sync runs on the service (`window.persistence = this`, `:124`), not the utils copy.
- (b) Shapes. `sync_progress.device_boards` is unset until the first `note_device_boards` call of the sync, which also
  sets `device_boards_read_at` (`utils/sync_board_fallback.js:64-73`); later calls only add. Writers: `:2904`,
  `:3005`, `sync_rollup.js:193-195` (adds rows the sync stores). Root and supervisee `sync_boards` run side by side
  (`:2280` step 3, `:2292` step 4), so the root's read is not guaranteed to come first. `fresh_revisions` is a flat
  map of board ids (`1_2`) and keys (`user/key`); the loop uses ids only (`:2908`).
- (c) Cross-file claims. CONFIRMED: a keyed `find_all('board', ids)` prefixes each id with `board::`
  (`utils/dbman.js:96-111`), matches `ref_id` (`:347`), which a stored board carries as `board::<id>`
  (`:146-147`, `:501`), and returns rows with the prefix stripped (`:116-117`). On SQLite it is a
  size query plus one batch per 4,000,000 characters or 500 ids, each `WHERE ... IN (...)` (`:388-424`; `ref_id` is
  indexed, `:866`); a whole read of a small table is the same two statements. An empty list would send `IN ()`,
  which SQLite accepts (sqlite.org/lang_expr.html, checked 2026-12-18; tried on 3.45.1): the empty-list branch saves
  one statement (the size query finds no rows, so no batch runs), it does not avoid an error (corrected after review). On IndexedDB it still
  walks the whole store (`:296-320`), so the browser saves no reading time. CONFIRMED: `fake_dbman`
  (`tests/helpers/ember_helper.js:248`) matches a one-id list only (string coercion). So the whole-sync test lists one board for its
  supervisee, and the multi-id path rests on the real dbman code above; the helper's unit tests use a fake storage
  that records calls. A rebuild that needs more ids in a whole-sync test must extend `fake_dbman` first.

## Change 1: proposal

Diagnosis: on the installed app, each supervisee's `sync_boards` re-reads the whole board table to compare that
supervisee's listed boards, and the reads pile up on the one-statement-at-a-time bridge (measured above). Corrected
after the re-measure (below): a 1-row read waits as long, so the wait is not the reads' size; whether it is the
bridge's queue or the main thread is INFERRED, not separated.

- A (chosen): once this sync has read the whole table (`device_boards` set), a later `sync_boards` reads only the
  rows its revisions list names, by id; none listed, no read; over 500 ids, the whole table as now. The first read
  of a sync stays whole, so `device_boards` is complete for `known_on_device`. Fresh at the time of use, bounded by
  that user's boards. New helper `read_listed_boards` in `utils/sync_board_fallback.js`.
- B (rejected): keep the root's whole list in `sync_progress` and reuse it. Holds every board's content for the
  whole sync (the reason `local_boards` keeps only ids, `board_revocation.js:114-116`), and the list goes stale while
  the root's walk stores boards.
- C, simplest (rejected): run the supervisee reads one at a time. Removes the pile-up but keeps up to 14 whole reads.

Risks: a supervisee row stored between the root's read and its keyed read is now seen (fresher than before; no
behaviour depends on missing it). The 500 cap stays under SQLite's oldest variable limit (999). Browser cost is
unchanged (IndexedDB walks the store either way). Unresolved: none load-bearing; the emulator re-run measures it.

Tests: (1) unit tests of the helper (whole read before the sync has read the table, keyed read after, no read for
an empty list, whole read over the cap, keys with `/` left out). Mutations: drop the `device_boards` check, drop the
cap, drop the empty-list branch. (2) A whole sync with one supervisee whose board is on the device and current:
exactly 2 whole-table board reads (root `sync_boards` + `local_boards`), one keyed read naming the supervisee's
board, the board `cached` and not requested. Mutation: restore the whole read at `:2904` (3 whole reads).

Red run (before the fix, 2026-12-18): the 5 unit tests fail (`read_listed_boards` is not a function); the sync test
failed with 4 whole reads, not the 3 I had traced. The fourth: a sync without errors settles
(`board_revocation.js:429-432` `finish_sync` -> `settle` -> `apply_revocations` -> `local_boards()`, `:387`), a whole
read even with nothing to mark. It did not show on the emulator because every run there had picture errors, and
`settled_decision` gives no decision then. So a clean sync reads the whole table 3 times plus once per supervisee,
plus the changed scan. The test's expectation was corrected from 2 to 3 (after the fix) before the fix was written.

## Change 1: emulator re-measure (2026-12-18) and what it changes

The fix built, packaged, installed with `adb install -r` over the same app (data kept: `sync_m_caseload`
signed in, the same 44-row table), two repeat syncs.

| Sync | Whole board reads | Supervisee reads (rows) | Each supervisee read | Span of the supervisee reads | Whole sync |
|---|---|---|---|---|---|
| before, repeat 2 | 3 (193 to 216 ms) | 10 whole (44 rows each) | 2,738 to 3,026 ms | about 4.2 s | 368.1 s |
| fix, run 1 | 3 (181 to 248 ms) | 12 keyed (1 or 2 rows each) | 925 to 4,290 ms | 9.0 s | 452.2 s |
| fix, run 2 | 3 (288 to 308 ms) | 12 keyed (2 rows each) | 3,824 to 4,213 ms | 10.7 s | 407.8 s |

- MEASURED: the fix does what it says: the supervisee syncs read 22 to 24 rows in all instead of 10 whole tables.
- MEASURED, and it corrects the diagnosis above: a keyed read of 1 or 2 rows took about as long (1 to 4 s, mostly
  about 4 s) as a whole-table read did. INFERRED, not separated: that time is waiting, either in the bridge's queue
  or on the main thread. The wrapper times call to callback; the shell's bridge (`lingolinq_mobile` 90b04fd,
  `www/sqlite_bridge.js:128-150`) runs each success callback, where dbman parses the rows, inside the queue slot,
  and dbman adds a `setTimeout(0)` (`dbman.js:368-370`). No count of queued statements and no main-thread lag were
  taken. Next time wrap `dbman.db.executeSql` (queued, ran, called back) and add a main-thread lag probe.
- The test could not show a saving: on a 0.33 MB table a whole read and a keyed read are both a size query plus
  one batch, so change 1 removed no statements, only about 330 KB of transfer and parsing per read. On this table
  the fix shows no gain in elapsed time.
- NOT like-for-like: every run retried pictures that cannot load, and after the reinstall the sync covered all 12
  supervisees (rows for `sync_m_case_11` and `_12`
  appeared, 44 to 52 rows; errors 43 to 51 are their pictures). This matches the follow-up below: on a device synced
  before, the full-list refetch can land before the sync. Not caused by the fix: no duplicate rows, and the new rows
  are exactly those two users' boards.
- What the fix still saves (ESTIMATED, not measured): with a real caseload's table (about 11 MB, 3 batches) a whole
  read is several statements and real work; at 112 to 161 ms per MB, ten supervisee reads would add about 12 to 18 s,
  keyed reads almost none. A one-point linear estimate (see the caseload estimate above). Measuring that needs a large-caseload table on the device.
- Stopped here (Rule 0.13): two wrong calls in this session (the test's read count, corrected before the fix; the
  cause of the wait). Decision for Traci: ship the fix as a work-saving change with the estimate, measure with a large
  caseload first, or drop it.

## Follow-up (not F9): supervisees after the tenth, adversarial review (2026-12-18)

Reviewed by the `adversary` agent at 81b7726c4 (a commit on the removed measurement branch, not on GitHub; its
app code is develop b26df3eac); the main citations checked by me (marked).

- Verdict: holds with limits. Supervisees 11 and up are synced only when the client's full-list refetch has finished
  and no user save has run since; nothing tells the person when they are skipped.
- CONFIRMED (checked): the user JSON sends the first 10, sorted by user name (`lib/json_api/user.rb:270`,
  `app/models/concerns/supervising.rb:104`). The sync walks `user.get('supervisees')`
  (`services/persistence.js:2594`) and does not wait for the refetch (`models/user.js:807`, `:849-853`, an observer on
  `load_all_connections`, which `services/app-state.js:2804` sets). The first sync on a device saves the user
  (`ever_synced`, `persistence.js:3478-3481`).
- OBSERVED 2026-12-18 after the fix's reinstall: a cold start on the synced device synced all 12 (rows for
  `sync_m_case_11` and `_12` appeared), as the review predicted; fresh devices synced 10.
- CONFIRMED in code, not run: a save puts `supervisees` back to the server's 10 (ember-data 5.3 commits the
  server's answer over local values, `@ember-data/json-api/dist/index.js:1631-1638`); both measured fresh-device runs
  had the first-sync `ever_synced` save. A reload does not: it keeps a locally set value unless the server sends the
  same one (`:3011-3013`, `:2826`; local values are read first, `:1916`). The observer does not fire again until
  `sync_stamp` changes, and that save does not change it (only `save_with_sync` does, `app/models/user.rb:2435`,
  e.g. when a supervisee is linked, `app/models/concerns/supervising.rb:553`). Side note, no effect: the refetch guard
  compares `all_connections.stamp` (`models/user.js:821`) while `:822` sets `all_connections.sync_stamp`, but the
  observer only runs on a `sync_stamp` change, when a correct guard would refetch too. (A first round of review
  fixes said a reload resets the list and the guard refetches every time; both were wrong and are withdrawn.)
- CONFIRMED (checked): supervisee boards do not arrive another way: `board_revisions` starts from the supervisor's
  own home, sidebar and (if set) starred boards (`app/controllers/api/users_controller.rb:788-794`).
- Inherited from upstream (cap in the first public commit; the refetch added upstream for the UI, never for sync).
- Impact (code reading): offline, supervisee 11 and up have no boards on the device, and Sync Details reports
  success. Stage: beta testers with few, fake communicators: Medium, follow-up, not blocking.
- Caution for the fix: the cap is the only limit on how many supervisee syncs run at once. Lifting it needs a limit
  on concurrent supervisee syncs (F9's change 1 makes each one cheaper, not fewer).

Issue draft. Title: Supervisor sync skips communicators after the 10th (no offline boards, no warning). Body: a
supervisor's sync walks `user.supervisees` (`app/frontend/app/services/persistence.js:2594`); the user JSON caps it
at 10 by user name (`lib/json_api/user.rb:270`); the full-list refetch (`app/frontend/app/models/user.js:849-853`) is
not awaited, and a user save puts the list back to 10 until the next `sync_stamp` change. Seen 2026-12-18: 12 linked, 10 synced (emulator and browser).
Communicators 11 and up get no offline boards and Sync Details reports success. Fix: sync from the full list, also after
a save, limit concurrent supervisee syncs; a failing test with 12 supervisees first.

## Log

- 2026-12-18: worktree and log created.
- 2026-12-18: browser caseload runs (above); APK built and installed; first emulator sync started as `sync_m_core`.
- 2026-12-18: emulator core and caseload runs done; conclusion written; decision on change 1 left to Traci.
- 2026-12-18: change 1 built, tests red then green, four mutants caught; emulator re-measure: reads keyed as intended, no elapsed gain on the small table (wait is the bridge queue); adversarial review of the supervisee cap recorded; stopped for Traci's decision.
- 2026-12-18: Traci: park change 1, close F9 with the findings. Log and lessons moved to a docs-only branch.
- 2026-12-18: Traci: remove the change 1 branch rather than park it; the code was not kept.
- 2026-12-19: #1601 reviews: Codex clean on f62d08a; senior-dev pass approve with fixes (2 Medium, 5 Low); adversarial pass ship with conditions (3 Medium, 3 Low; 38 of 39 citations confirmed, the `IN ()` claim wrong). Every finding checked against the code and fixed here: superseded Conclusion lines marked, the queue diagnosis relabelled INFERRED, the small-table test's blindness stated, the linear estimate doubted, 14 reads not 13, the cap's other reset paths, the driver written down.
- 2026-12-19: adversarial review of the review fixes: the F3 fix was wrong (a reload keeps the list; the guard mismatch has no effect); withdrawn, save-only reset restored. Two Low fixes (queue diagnosis relabelled in the proposal and caseload bullet; an empty list saves one statement).
