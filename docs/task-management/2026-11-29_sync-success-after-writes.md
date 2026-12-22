# 2026-11-29: a sync reports success before its boards are on the device (#1341)

Branch `traci/fix/sync-success-after-writes`, worktree `/home/tracid/LingoLinq-AAC-sync-writes`, base `origin/develop`
`4a22206fe`. Process: `/fix-proposal` (sync and offline is in its required scope). No separate adversarial proposal
review (not auth, isolation or billing); a self-review of the proposal against the code is recorded below.

## Defect (reproduced 2026-11-29, issue #1341 comment)

A manual sync of a 34-board account reports "succeeded" while 1 to 15 boards are not yet written to the device. If
the app is closed right after, those boards are lost (10 of 34 in one Android run, 8 in desktop Chromium), yet the
sync log lists them as downloaded and the status stays "succeeded".

## Learnings consulted

- archive 2026-11, "A sync's result card is decided before its log is written" (2026-11-19): the status is set before
  the log entry, and observers run inside that set. The fix keeps that order and moves the wait BEFORE both, so the
  card and the log are decided after the writes.
- archive 2026-11, "offline save paths" (2026-11-08): the adapter runs the UTILS persistence copy, whose findRecord
  calls the module-local `store_eventually` and queue; a queue fix needs both copies and a test on the utils
  module-local instance. Followed: both copies' queues are drained and the test queues on the utils instance.
- archive 2026-11, "The device has one sync result" / "A cancel is the sync id" / "A cancelled sync whose walk
  resolves lands in the SUCCESS branch" (2026-11-11 to 13): a cancel during the wait must end through
  `end_canceled_sync`, which is the first check of the success branch, so it does.
- archive 2026-11, "Do not add a line in services/persistence.js above the ESLint baseline" (rows to 4465): edits
  above it are same-line; new code is in a new module and the last reopen.
- archive 2026-11, "Commit before planting mutants; restore with absolute paths" (2026-11-19).
- archive 2026-01 to 09, persistence-sync harness flake entries (2026-07-13, 2026-07-22): do not add
  `refresh_after_eventual_stores.waiting` to `syncSettled()` (sticks true and hangs). The fix creates no timer when
  nothing is queued, so gated tests see no new pending work.
- archive 2026-11, "Review the 'just wording' commits too": a change to what the walk reports gets the same review.

## Fact sheet

(a) Where the value is READ

- CONFIRMED `services/persistence.js:2398-2410`: the success branch sets `sync_status` ('finished' / 'succeeded') and
  persists `last_sync_status`, then pushes the `sync_log` entry (`:2423-2432`). It runs in
  `complete_sync = track_buttons.then(...)` (`:2374`), after `RSVP.all_wait(sync_promises)` (`:2341`) and
  `sync_buttons` (`:2373`). Nothing on that path looks at `eventual_store`.
- CONFIRMED `services/sync-notice.js:74` reads `persistence.sync_status` (or 'syncing' while a follow-up waits);
  `components/sync-progress-drawer.js:28` shows the 'saving' stage while the notice status is 'syncing'. So the
  drawer keeps saying it is saving for as long as `sync_status` stays 'syncing'.
- CONFIRMED the Sync Details rows come from the log entry's `statuses` (`:2427`), copied from
  `sync_progress.board_statuses` and annotated with `sync_progress.errors` (`:2385-2397`).

(b) Every shape: which sync writes are queued, and who writes them

- CONFIRMED `adapters/application.js:2,48` mixes in `persistence.DSExtend` from `utils/persistence.js`; the Proxy
  (`utils/persistence.js:4569-4604`) returns a property of `window.persistence` only when it is `in` the service
  instance, and the service's `DSExtend` is a class static (`services/persistence.js:4243`), so the UTILS findRecord
  runs. It saves every record fetched from the server with the module-local `persistence.store_eventually`
  (`utils/persistence.js:4392`): board rows (board_lookup's first find and `record.reload()`,
  `services/persistence.js:2763,2782`), the user ('self'), button sets, anything else Ember Data fetches.
- CONFIRMED `utils/board_download.js:78` (`late_deps`) stores a late board answer through the same utils
  `store_eventually`.
- CONFIRMED a queued board's images and sounds go back into the queue as their own entries when the board row is
  written (`store(..., eventually=true)`, `utils/persistence.js:707,735-745`).
- CONFIRMED the pre-batch path (`services/persistence.js:2974`) writes boards directly with `store`, not the queue.
- CONFIRMED two queues exist: the utils module-local `persistence.eventual_store` (`utils/persistence.js:646-695`)
  and the service's `this.eventual_store` (`services/persistence.js:652-704`). The service's queue is fed only by the
  service `store(..., true)` (its own `next_eventual_store`) and its unused DSExtend; in practice the sync fills the
  utils queue.
- CONFIRMED `next_eventual_store` writes one entry per tick, 200 ms apart (`utils/persistence.js:693`,
  `services/persistence.js:702`), and does not keep the write's promise: an entry shifted off the queue is in flight
  and invisible (`utils/persistence.js:679`, `services/persistence.js:688`). An empty queue is therefore not "written".
- CONFIRMED `LingoLinq.sync_testing` makes `store_eventually` write at once (`utils/persistence.js:647`,
  `services/persistence.js:654`), so the sync tests never queue; the red test queues on purpose.
- CONFIRMED a written board is recorded in `sync_progress.boards_done` by both `store` copies
  (`utils/persistence.js:757`, `services/persistence.js:769`, `utils/sync_rollup.js:187`) only while `sync_progress`
  exists. The success branch clears `sync_progress` (`:2398`), so the wait must come before that line.
- CONFIRMED `confirmed_statuses` (`utils/sync_rollup.js:209`) turns a download not in `boards_done` /
  `device_boards` into 'not_saved'; it is used by the two stop paths only (`:2439`, `:5119`).
- CONFIRMED the utils `store` failure branch does not count the failure (`utils/persistence.js:759-772`, no
  `note_failed_write`), unlike the service copy (`services/persistence.js:772`). A queued write that fails is not seen
  by `end_sync_if_storage_failed`. (Not changed here, see "Not covered".)

(c) Cross-file claims

- CONFIRMED supervisee syncs run inside the root sync's steps (`services/persistence.js:2295`, awaited at `:2341`),
  and the success branch runs only when `sync_progress.root_user == user_id` (`:2376`). One wait at the root covers
  the supervisees' queued writes.
- CONFIRMED cancel: `cancel_sync` (`:5137` -> `:4903` -> `:1990`) sets `_canceled_sync_id` and
  `sync_progress.canceled`; the success branch's first check is `end_canceled_sync` (`:2376`, `:5113`), which logs
  the cancel with `confirmed_statuses` rows. A wait that returns early on cancel ends there.
- CONFIRMED `boardRevocation.finish_sync` makes no revocation decision when there is any error
  (`utils/board_revocation.js:251`): reporting unsaved boards as errors defers revocation marks to the next sync, the
  conservative direction.
- CONFIRMED the test harness clears both queues (`tests/helpers/sync-test-cleanup.js:71-83,182-197`); the Proxy has
  no `set` trap, so `persistence.eventual_store = []` there clears the utils module-local queue.
- ASSUMED (not load-bearing): a board left unwritten after the time limit is downloaded again by the next sync,
  because it is not on the device (`known_on_device` / `safely_cached_boards` would not list it). Not verified end to
  end; the emulator check below covers it.
- ASSUMED (not load-bearing): IndexedDB and the SQLite row queue settle writes fast enough that a prompt sequential
  flush finishes well inside the time limit on a slow tablet. Not measured on a device here.

## Proposal

Diagnosis: the success branch (`services/persistence.js:2374-2432`) reports and logs the result as soon as the walk
and `sync_buttons` resolve. The boards' rows were only queued by the adapter (`utils/persistence.js:4392`) and are
written 200 ms apart (`:693`), with the last shifted one in flight and untracked (`:679`).

Candidates:

- **A (chosen): wait for the queued writes before the result.** A new module `utils/sync_write_drain.js` knows every
  queue owner (the utils instance registers itself; the service passes itself), tracks each in-flight queued write,
  and drains: it writes the queued entries one at a time, each after the previous settled, without the 200 ms gap,
  until both queues are empty and nothing is in flight, or a time limit passes, or the sync is cancelled. The success
  branch waits for it (same-line change at `:2374`), so `sync_status` stays 'syncing' (drawer: saving) until then and
  the status and log are decided after the writes.
- **B: sync writes bypass the queue (`store` directly).** Rejected: the queue is the adapter's for every fetch, not
  only the sync's; bypassing it for the sync means telling the adapter which fetches belong to a sync (a flag through
  Ember Data's `reload()`, which has no channel for it), or writing twice. It also gives up the merge of repeat saves
  (#1221) and needs the same in-flight wait anyway, since the sync would still have to await those writes.
- **C: only make the queue faster (shorter gap).** Rejected alone: it narrows the window, it does not close it.
  Folded into A as the drain's prompt flush.

Decisions:

- **Prompt flush:** yes, once the walk has ended. One write at a time, each awaited, so at most one queued write is in
  flight, the same as the 200 ms ticker; the queue only shrinks, so memory does not grow. The ticker keeps running and
  may take an entry too; both shift from the same array, so nothing is written twice.
- **Global drain:** the wait covers everything in both queues, not only sync records. Cost: a record the app queued
  for an unrelated reason during the sync is written before the result, a few milliseconds each. Selecting sync
  records would need the adapter to tag them (B's problem). Global is simpler and only ever more conservative.
- **Time limit:** 30 s (`SYNC_WRITES_MS`). The worst case seen was 15 s at the 200 ms pace; the flush is faster. At
  the limit the sync ends 'finished' (not 'succeeded'): each board the sync downloaded whose row is not on the device
  (`confirmed_statuses` 'not_saved') gets an error "Not saved on this device yet. Sync again to save it.", so the
  drawer and Sync Details say it did not save. Queued writes left keep being written by the ticker in the background.
  Pictures' and sounds' own records still queued at the limit do not make an error: the board row is what opens
  offline. Not 'failed': the rest of the sync did finish and saved what it says.
- **Cancel:** `cancel_sync` stops the wait at once (last reopen), and the success branch ends through
  `end_canceled_sync` as today, with `confirmed_statuses` rows. Queued writes continue in the background.
- **Supervisor syncing a supervisee:** the wait runs only in the root sync's success branch (`root_user == user_id`);
  it also covers the supervisees' writes. A root sync for someone else (#1230) waits the same way; it still publishes
  nothing to this device's status.
- **Honest log:** covered for the time-limit case (unwritten boards are errors). A board whose queued write FAILED
  after a full drain is still listed as downloaded (utils `store` does not count failures); see "Not covered".

Risks: an extra promise hop before the result in every sync (tests: no timer is created when nothing is queued, so
the harness's settle checks see nothing new); a stuck device write delays the result by up to 30 s (the drawer keeps
saying saving, Cancel works); a timed-out sync reports errors for boards that may land a moment later (conservative).

Open questions: the right limit on a slow tablet is not measured; the emulator check below should record how long the
drain takes for 34 boards.

Tests (red first), in `tests/utils/persistence-sync-test.js`:
1. a queued board write still in progress when the walk ends: the status changes from 'syncing' only after the write
   landed, and the result is 'succeeded'. Mutation: remove the wait -> red.
2. a queued board write that never lands: the sync ends 'finished' within the time limit and the log lists the board
   with an error, not as downloaded. Mutations: ignore the time limit -> red (hang); drop the unsaved errors -> red.
3. Cancel during the wait ends the sync as cancelled promptly. Mutation: the wait ignores cancel -> red.
Unit tests for `utils/sync_write_drain.js` cover the in-flight tracking and the flush order.

Self-review against the code (before editing): checked that `sync_progress` is still set at `:2374` (cleared at
`:2398`, inside the branch), so `boards_done` keeps recording during the wait and the drawer stays up; that the
failure branch (`:2437`) is untouched (a failed sync claims nothing); that `note_board_written` reads
`root.get('sync_progress')` where root is the service (`utils/persistence.js:119-125`), so writes made by the drain
through the utils `store` are recorded; that the `.eslint-todo` has no rows on `:2374`, `utils/persistence.js:679` or
`services/persistence.js:688`, so same-line edits there move nothing.

## Implementation

Commits: `63f83f63b` (red tests, this log), `44aa992e6` (fix and the test-harness correction).

- `app/utils/sync_write_drain.js` (new): owner registry, `track_eventual_write`, `writes_pending`,
  `drain_eventual_stores` (`{promise, stop}`, resolves 'drained' / 'timed_out' / 'stopped', never rejects; no timer
  when nothing is pending; the limit uses `setTimeout`, cleared on finish), `unsaved_board_errors` (via
  `confirmed_statuses`, one per board), `SYNC_WRITES_MS = 30000`.
- `services/persistence.js`: same-line edits at `next_eventual_store` (tracks the write) and `complete_sync` (waits for
  `await_sync_writes`); `await_sync_writes` and the drain stop in `cancel_sync` in the last reopen; import at the end.
- `utils/persistence.js`: same-line tracking edit in `next_eventual_store`; import and `register_eventual_owner` at
  the end.
- New user-facing string `sync_board_not_saved_yet` ("Not saved on this device yet. Sync again to save it."). Locale
  files are not edited here (the i18n generator run is batched, as for earlier sync fixes).

### A test-harness trap found on the way

The first red run failed on develop, but partly for the wrong reason: `primeSyncHarness` (persistence-sync-test.js,
the module's `beforeEach`) stubs `lingoLinqExtras.storage.store` to write settings only, so a stub on
`capabilities.dbman.store_internal` never saw the board write. With the fix in, the tests stayed red: the drain wrote
the board, and the harness resolved it without the test noticing. A probe build (console lines in `await_sync_writes`
and the utils `store`, removed after) showed the drain engaged and the write reaching `storage.store`. The tests now
answer the board's write at `storage.store`, and the red run was repeated at that version. Lesson in the archive.

### Verification

- Red on develop (app code swapped back to the `origin/develop` copies, tests at the final version): all four
  integration tests fail. "still being written" and "still queued": `board_written` false when the status left
  'syncing'. "never lands": 'succeeded', expected 'finished'. "cancelled while it waits": 'succeeded', expected null.
- Green with the fix: 12 of 12 (8 unit, 4 integration), no retries.
- Mutations (restored from HEAD after each, `git status` clean):
  - A, the result does not wait (`complete_sync` without `await_sync_writes`): all 4 integration tests red.
  - B, no time-limit timer, and Cancel does not stop the wait: unit "time limit" red, "never lands" red (hang),
    "cancelled while it waits" red.
  - E, the unsaved-board errors are not added (alone): "never lands" red ('succeeded').
  - C, the 200 ms ticker's write is not tracked (plus E): "still being written" red, and the two other tests whose
    walk ends with the write in flight; "still queued" stays green, as expected (the drain writes that one itself).
  - D, the utils instance is not registered: unit registration test and all 4 integration tests red.
- `node scripts/eslint-todo-gate.js`: `new=0`.
- Wider targeted run (`--filter "/persistence|sync|storage failures/"`, 664 tests) at `44aa992e6`: 648 pass, 9 skip,
  **7 fail**. The four new tests pass; the failures are the tests that run right after them (543, 544, 547, 551, 552
  each took ~30.6 s, plus 548 and 553 collateral). The same tests passed in the earlier run of this filter, before
  the harness correction, when the new tests' board write never started. See "STOPPED HERE".

## Second unit (2026-11-29): abandoned writes, held test writes, failed queued writes

The first unit stopped (Rule #0.13) after the wider run showed 7 failures: the "never lands" and "cancelled while
it waits" tests left a board write that never answers, still tracked, so every later sync waited the full 30 s. That
was a production gap too. Commits: `ca0b44b72` (red tests), `d385c4a0c` (fix).

- **Abandon on timeout** (`utils/sync_write_drain.js` `finish`): at the time limit each owner's `eventual_writes` is
  cleared, so a write the device never answers holds one sync for the limit, not every later sync. The later sync's
  own downloads are queued afresh and tracked as usual.
- **Cancel ('stopped') keeps tracking.** Cancel can come at any moment, so those writes have not had a full limit and
  are usually healthy and about to land; the next sync should wait for them, and its own limit (followed by
  abandonment) still bounds them. Unit test "a write in flight when the wait is stopped is still counted".
- **Test hygiene:** the queued-write tests keep each held board write's answer (`held_board_writes`) and
  `endQueuedWriteSync` answers them, so no pending write reaches the next test. (A test that fails before its
  `runs` block still leaks; with the abandonment fix, a leak now costs a later test at most one limit.)
- **Failed queued write counted** (item 5, cheap): the utils `store` failure branch now calls `note_failed_write`
  (same-line edit, import at the end), as the service copy does. A sync whose queued board write fails ends 'failed'
  with `storage_failed` in the log instead of listing the board as downloaded.

Red (branch at `44aa992e6` + the new tests): unit "no longer holds a later drain" failed ("the abandoned write is not
counted": true); "should not hold a later sync for a board write an earlier sync gave up on" hung (30.7 s); "should
not report a sync as succeeded when a board's queued write failed", run alone, got 'succeeded' (expected 'failed').
Green: all 16 new tests (10 unit, 6 sync), no retries. ESLint gate: `new=0`.

Mutations (restored from HEAD each time, `git status` clean):
- F1, no abandonment on timeout: unit "no longer holds a later drain" and "should not hold a later sync..." red.
  The next two tests also failed, as collateral: the failed test's held write leaked (its cleanup did not run), so
  the following sync hung 30.6 s and its late assertion landed in the cancel test.
- G, no `note_failed_write` in the utils store: "queued write failed" red alone ('succeeded').

Reconciliation, same filter `--filter "/persistence|sync|storage failures/"`, same machine (another session was
running Ember tests at the same time; this run used `--test-port 7461`):

| Run | Tests | Pass | Skip | Fail | Tests >= 10 s | Retries |
|---|---|---|---|---|---|---|
| origin/develop `4a22206fe` (throwaway worktree) | 652 | 643 | 9 | 0 | 0 | 0 |
| branch `d385c4a0c` | 668 | 659 | 9 | 0 | 0 | 0 |

The branch has exactly the 16 new tests more; there is no test failing on the branch that passes on develop, and no
test is missing from either run.

## Not covered

- After a full drain, a finished sync's rows do not go through `confirmed_statuses`; with every write settled and
  failures now counted, none should be left unsaved, but it is not asserted.
- A failed queued write that is not a sync's own (any utils write failing while a sync runs) also ends the sync
  'failed', the same rule the service copy already applied (PR #1268).
- The drawer's progress line ("Saved so far: N boards.") counts boards the walk visited, not writes, so during the
  wait it may show the full count while it still says it is saving.
- The 30 s limit and the flush speed are not measured on a slow tablet.
- Not checked end to end: that a board reported as not saved at the limit is downloaded again by the next sync.

## End-to-end check to run (emulator, kill-run mode)

On a build of this branch, the 34-board account, the existing `emu-checks.js` harness:
1. Normal run: after the walk ends the drawer still says it is saving; when the result appears the device has 34 of
   34 board rows (count in the same step that sees the result). Record the time from the last board visited to the
   result (the drain time), to judge the 30 s limit.
2. Kill run: force-stop Chrome the moment the result appears, reopen offline: 34 of 34 boards, each opens, and Sync
   Details matches the device.
3. Cancel during the saving stage after the walk ends: the sync ends as cancelled within about a second, never
   "succeeded", and Sync Details marks only written boards as saved.
4. Optional, slow writes (CPU throttled): the result still waits; a run over 30 s ends 'finished' naming the unwritten
   boards as not saved, and the next sync saves them.

## End-to-end check results (2026-11-30, branch at cb9b4c8e7)

Chrome 124 on the Android emulator and desktop Chromium (Pixel 7 profile), the 34-board Basic account, local server
with the offline shell on. Develop's numbers are from the 2026-11-29 runs on fd48e5827.

| | develop | this branch |
|---|---|---|
| Board rows on the device when the result appears (emulator) | 32, 33, 26, 23 of 34 | 34/34 in all 5 runs (the wait started at 23 to 27) |
| Same, Chromium | 19, 26, 19 of 34 | 34/34 (2 runs) |
| Chrome force-stopped right after the result, reopened offline (emulator) | 24/34, ten boards lost | 34/34, all 10 previously lost boards open (2 of 3 runs; see below) |
| Same, Chromium | 26/34 | 34/34 |
| Walk end to result | result before the writes | 73 to 224 ms (emulator), 20 to 25 ms (Chromium), 2,085 ms with the CPU slowed 6x |
| Cancel during the saving stage | n/a | ended 19 ms after Cancel, never 'succeeded', log `canceled: true` |

Sync Details after the kill-run reopen: "34 of 34 boards and folders are saved on this device", matching the device.
CONFIRMED (run logs). Two items not settled:
- One of three emulator kill runs reopened signed out (34/34 were written before the stop), so its boards could not be
  read. Probably the session not yet saved about 10 s after sign-in; cause not established.
- The drawer's text during the wait was not read (the harness found no drawer element during the 0.1 to 2 s wait).

## Review of #1450, 2026-12-01

### Codex P1 and the en.json key (after the stop)

- **Cancel during the walk** (`2569ce80a`): Cancel pressed before `await_sync_writes` created the wait left nothing for
  `cancel_sync` to stop, so a hung write held the cancelled sync for the limit. `await_sync_writes` now returns at once
  when `sync_progress.canceled` is set, beside the `root_user` check (same line count). The red test (`ac4c961d9`,
  "should end a sync cancelled before it starts waiting for its board writes, without waiting for them") failed after
  30.6 s before the fix, passed with it, and went red again with the check removed.
- **en.json** (`364015c9a`): `sync_board_not_saved_yet` added to `public/locales/en.json` (every key must be there;
  `spec/templates/i18n_key_completeness_spec.rb:66`).
- Runs recorded by the session that made them (coordinator report, 2026-12-01; not re-run here): the sync filter, 705
  tests, green; after merging origin/develop (including #1371's sync counters; the end-of-file import conflicts were
  resolved by keeping both), the widened filter `/persistence|sync|storage failures|board_verdicts|board verdicts|counters|summary/`
  ran 767 tests: 758 pass, 9 skip, 0 fail, no test of 10 s or more.

### Adversarial review: two Mediums, fixed in this unit

- **M1, the batch download's saves were not waited for.** The pre-batch step in `sync_boards`
  (`services/persistence.js`, the `need_fresh_ids.length < 100` branch) saves each board with `store()` directly, not
  through the adapter's queue, so `await_sync_writes` never saw those saves. Each save's `.then` calls `next_batch`,
  so in a chunk of two or more boards the FIRST save to settle resolved the batch while the others were still being
  written. CONFIRMED by a red test first written with one board, which passed: with one board, `next_batch` runs only
  after that board's save, so the race needs a second board. The test now batches two boards and holds the second
  board's write 1.5 s; red on the branch: written when the result appeared = false, status 'succeeded'.
  - Chosen: track each batched save (`track_eventual_write(_this_sync_boards, <the store promise>)`, same line), so the
    existing wait covers it. `_this_sync_boards` is the service, which `await_sync_writes` passes as an owner.
  - Rejected: making the batch resolve only after its chunk's saves settle. It changes the walk's timing (the walk only
    needs the boards in memory, `lookups`), and it would still leave the result relying on the walk for writes; the
    tracking puts every board write behind the same wait.
- **M2, a fixed 30 s limit from the start.** A large healthy backlog (100+ boards on a slow tablet, the ticker at 5 per
  second) could pass 30 s while writes kept landing, and turn boards into "Not saved on this device yet" errors that
  were wrong seconds later. The limit is now an idle limit: it restarts each time a write settles (the drain's own and
  the ticker's it is waiting on), and the wait gives up only after 30 s with nothing landing. Abandon-on-timeout and
  `stop()` are unchanged; the never-settles unit test still expects 'timed_out'. Red: two unit tests (five 40 ms writes
  with a 100 ms limit; three ticker writes landing every 70 ms with a 100 ms limit) got 'timed_out'.

Commits: `25c3e79b9` (red tests), `4a72ef50d` (fix). Green: the 19 new or affected drain and sync tests. Mutation
(both fixes removed in one build, their tests do not overlap): the two idle-limit unit tests and the batch test red
(batch: "true false succeeded"), everything else green; restored from HEAD. ESLint gate: the only new findings are the
4 `lingolinq/no-orphaned-action` warnings in `batch-recording.js`, `confirm-grow-board.js` and
`confirm-partial-board.js`, which come from the rule reading the main checkout's older files; none is in a file this
PR touches.

After merging origin/develop again (`1fbf2d8a0`; conflict at the end of `learnings-archive/2026-11.md`, both entries
kept, develop's first), the widened filter ran 776 tests: 767 pass, 9 skip, 0 fail, no test of 10 s or more, no
retries. Against the previous 767 (758 pass): +9, of which 3 are this unit's new tests; the other 6 are tests the
develop merge added that match the filter (not itemized).
