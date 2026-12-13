# Boards stay current across devices (check on open, 2-minute check, update between taps)

Date: 2026-12-12. Owner: Traci (decisions), written by Claude. Stage E part 1 of the board caching redesign (#1470),
plus fix 2 of the proposal "Making boards load instantly" (https://claude.ai/artifact/DrrLHAnFtmR6tfrS9gH6BJ).
Code map: `~/lingolinq-handoff/2026-12-12-stage-e/CODE-MAP.md` (outside the repo; re-checked lines below).

## Why

- Staging check P1 (2026-12-12): a button label changed on another device did not appear without a reload. The
  revisions check ran and dropped the changed board, but the board on screen is never redrawn
  (`app/frontend/app/utils/board_detail_cache.js:1481-1491`, "Redrawing a board while it is on screen is stage E"), and
  `_check_revisions` returns the changed ids (`:1417`) to callers that discard them (Modern route, Basic
  `board-alt.js:26`). On main, the first open after 5 minutes was fresh, so this is a visible change.
- Production measurement (2026-12-12, read-only): the first request for a set is 1,115 KB of uncompressed board data
  (161 KB gzipped); the opened board alone (`/tree?root_only=1`) is 73 KB (11 KB gzipped). Entering a set holds the
  screen until the whole set's board data is cached, up to 8 s (`utils/board_set_entry.js:14`). On slow 3G the home
  board took 89 s, 83 s of it board data.

## Decisions (Traci, 2026-12-12)

- A changed board on screen updates only between taps, never while someone is building a sentence (option b).
- Check on open with a 1-second limit; then a background check every 2 minutes while a board is on screen (every
  4 minutes on Data Saver or 2G). Measured: one check is ~0.08-0.09 s server time and 7-8 KB (production and staging
  logs since 2026-11-01).
- The device copy is used only when confirmed current (part 2, separate PR).
- No feature flag (board caching decision, 2026-12-04).

## Design (proposal, not built)

1. **Open from the board's own data (fix 2).** Entering a board shows it once its own data and its own pictures are
   ready (`root_only`), instead of waiting for the whole set's data. The rest of the set keeps loading behind it,
   nearest folders first (the existing warm). A folder opened before its data or pictures arrive waits for its own
   data and pictures only, with the existing loading message.
2. **Check on open.** If the last revisions answer is older than 2 minutes, run the check before showing a cached
   copy, for up to 1 s: confirmed current -> show the cached copy at once; changed -> fetch the new version (normal
   loading message); no answer in 1 s -> show the cached copy and let step 4 correct it.
3. **Background check every 2 minutes** while a board is on screen and the page is visible (4 minutes on Data Saver
   or 2G, the signal #1538 uses).
4. **Update the board on screen at a safe moment.** When a check reports the board on screen changed: fetch it, then
   redraw with the existing primitives (Modern `_refresh_device_copy`-style rebuild through `_build_from_raw`, Basic
   `old_copy_gate.refresh_copy` + `redraw_board`) only when the sentence bar is empty and no button was tapped in the
   last ~1.5 s (`app_state.button_list`, `app_state.last_activation`), never in edit mode or with unsaved edits. Until
   then, keep the fetched copy ready and apply it at the next safe moment or navigation.

## Decision on step 1 (Traci, 2026-12-12)

Keep the 2026-11-29 rule: entering a top board still waits for the whole set's board data (up to 8 s,
`board_set_entry.js:14`), so no folder tap ever waits. Step 1 is dropped from this PR. The entry wait is shortened by
compressing API responses instead (proposal fix 1: the set's first page goes from 1,115 KB to about 161 KB), in its
own PR. This PR is steps 2 to 4: check on open, the 2-minute check, and updating the board on screen at a safe moment.

## Progress (2026-12-12, paused under Rule #0.13)

Written, NOT yet built or tested (no Ember build has run on this branch):
- Unit 1, `app/frontend/app/utils/board_detail_cache.js`: gap 2 minutes (`REVISIONS_CHECK_GAP_MS`), 4 on Data Saver or
  2G (`REVISIONS_CHECK_GAP_CONSTRAINED_MS`, `_revisions_gap_ms` reads `capabilities.constrained_connection` from #1538
  when present; until #1538 merges the gap is 2 minutes everywhere); the clock-moved-back guard compares with the
  4-minute maximum; `on_changed(fn)` listeners told which boards an answer dropped (`_notify_changed`, generation-guarded
  inside the answer); `revisions_answer_age()` and `revisions_gap()`.
- Tests for unit 1: `tests/unit/utils/board-detail-cache-freshness-test.js` (7 tests); the existing 4-minute test in
  `board-detail-cache-revisions-test.js` now runs with Data Saver on (Traci approved, 2026-12-12: keep its assertions,
  pin the case where 4 minutes still applies).
- `app/frontend/app/utils/board_freshness.js`: `check_before_serving` (1 s), `is_quiet` (no edit mode, empty sentence
  bar, no tap for 1.5 s), `watch` (15 s tick, the cache throttles to the gap; update applied at a quiet moment for the
  board that was on screen when the change was detected), `stop_all_watchers` for the harness.

Self-review fixes before any build (counted toward the stop): a duplicate `capabilities` import (the file already
imports it at its end); the watcher tick timed to the gap could fall inside the cache's throttle and double the
interval (now a 15 s tick); `when_quiet` recorded the board after the fetch, so an update could land on a board opened
meanwhile (now recorded at detection).

Session 2 (2026-12-12, `553b213fa`, still NOT built):
- Re-review of the session 1 code before continuing: no defect. Checked `appState` `last_activation` (set on every tap,
  `controllers/application.js`), `button_list`, `edit_mode`; `dropped` holds `entry.id || entry.key`, matched by
  `on_screen` against both; `_notify_changed` runs only after the owner and generation guard; the harness `stub`
  creates an absent property and deletes it on restore, so the Data Saver test works before #1538 merges.
- Steps 1 and 2 written: `tests/unit/utils/board-freshness-test.js` (14 tests) on a hand-driven clock through a new
  `timers` seam in `board_freshness.js` (the browser's timers stay untouched under Ember); `stopBoardFreshnessWatchers`
  in `tests/helpers/jasmine.js`, with the registration test.
- Step 3 (Modern): `model()` waits on `check_before_serving` and then skips a navigation superseded during the wait (the
  cache-hit branch sets `_raw_board_data` without a nav check; before the wait it ran synchronously). `activate` /
  `deactivate` / `willDestroy` start and stop the watcher. Controller: `_show_server_copy(merged, root_only)` extracted
  from `_refresh_device_copy`; `_update_on_screen(when_quiet)` fetches `latest_board` then applies when quiet.
  Found: Modern editing is the child route `user.board-detail.edit`, which keeps the parent route (and its watcher)
  active, and the app-wide `edit_mode` also needs `currentBoardState`. So `watch` takes an optional `busy()`; Modern
  passes the controller's `edit_mode`, and an update waits for it to clear.
- Step 4 (Basic): `board-alt.js` waits on the same check before `find_board`; watcher hooks as Modern;
  `old_copy_gate.js` gains `basic_board(appState)` (the lookup `blocks_basic_edit` already did, now shared) and
  `update_on_screen(appState, when_quiet)` (`refresh_copy` with the redraw deferred to the quiet moment). The record
  reload itself moves no button: the grid is drawn from `ordered_buttons` (`controllers/board/index.js` `current_grid`),
  which only `processButtons` changes; a background picture or colour can change before the quiet moment.

- Wiring tests: `tests/unit/controllers/user-board-detail-freshness-test.js` (fetched at once, drawn only when quiet;
  not drawn after the page left the board; one fetch at a time) and `tests/unit/routes/board-detail-freshness-test.js`
  (a navigation replaced during the wait does not serve). Basic's route change has no route-level test; its pieces
  (`check_before_serving`, `refresh_copy`, `redraw_board`) are tested on their own.
- First targeted run (440 tests): 1 failure, caused by this change: "two overlapping navigations: an abandoned board
  cannot paint over the next one" (`board-detail-device-copy-test.js`). `model()` now always waited a promise tick for
  the check, even with nothing to wait for, so a navigation replaced at once never sent its request and the test's
  pending request was left unconsumed (its rejection became a global failure). The test is unchanged (Rule #0.14):
  `check_before_serving` now returns null when it does not wait, and both routes then serve synchronously, as before.
  Also new-test lint findings fixed (a variable named `stop` read as QUnit's `stop()`; a `&&` in an assertion).
- Package install in this worktree: `npm ci` fails building `sqlite3`'s native module on Node 22 locally; the main
  checkout's install has no native binding either. Used `npm ci --ignore-scripts` then `npx patch-package` (no patches).

- Second build, targeted timing-strict run (`/board_freshness|board_detail_cache|old_copy_gate|board-alt|board_set_entry|
  board-detail|harness/i`): 455 tests, 0 failures, 0 skipped. The `[owner-gone]` warnings logged on the device-copy route
  tests also appear on neighbouring tests this change does not touch; not yet compared with a develop run.
- Mutants, one combined build (literal replacement, restored and compared byte for byte): gap back to 4 minutes; no
  `_notify_changed`; no quiet or busy check; no check before serving; no skip of a replaced navigation; controller draws
  without waiting for quiet; harness hook unregistered. 10 of 49 tests failed, each mutant caught by its own tests (the
  two route mutants are caught by the same test, which either alone fails).
- ESLint todo gate: no new findings.

- **Adversarial review of `e031798de`: block.** Five Highs, three Mediums, two Lows (report
  `/tmp/claude-1000/s/598562773366/scratchpad/adversary-freshness.md`, may be cleared). Re-checked at source before
  recording (CONFIRMED): the cache write on apply stamps `fetched_at` at apply time (`board_detail_cache.js` entry);
  `select_quick` and the Phrase Builder commit change only `sentence_parts`; `buttonTracker.buttonDown` and
  `scanner.actively_scanning()` exist and `is_quiet` reads neither; Basic has no loading template; an address-loaded
  record keeps the address as `id` and the numeric id in `_actual_id` (`serializers/application.js`).
  - F1 High: a held update is applied with no age limit, marked fresh, and can undo the person's own save (and a later
    edit then overwrites that save on the server). Fix: fetch at the quiet moment, drop it if the cache changed since
    detection, cancel it when edit mode starts.
  - F2 High: Modern sentences from Quick Phrases or the Phrase Builder count as an empty bar. Fix: Modern's `busy()`
    also reads `sentence_parts`.
  - F3 High: "quiet" ignores a press in progress, dwell, scanning and open modals; 1.5 s is shorter than a dwell or
    switch reach. Needs Traci: add those checks, or for dwell and scanning users apply only on the next navigation.
  - F4 High: after an on-screen update the scanner keeps the old cells and labels. Fix: re-arm scanning after the
    redraw (Modern `_rearm_scanning_after_build`; Basic likewise).
  - F5 High: every folder hop can wait up to 1 s (each with its own timer; the full second while the server hangs),
    and on Basic the old board stays tappable meanwhile. Needs Traci: wait only when arriving from outside the board
    pages (not on folder hops), skip it when the cached copy is newer than the last answer, one deadline per check.
  - F6 Medium: an address-loaded board never matches the change list (fix: report id and key, or read `_actual_id`).
    F7 Medium: Basic's record reload before the quiet moment blanks the prediction row (fix: reload inside the quiet
    step). F8 Medium: route wiring and the Basic path untested (route tests calling `activate`). F9 Low: the 1 s timer
    has no owner guard. F10 Low: until #1538, 2 minutes everywhere; no idle stop.

Traci's decisions on the review (2026-12-12):
- F3: dwell and scanning users never get an in-place update; a changed board shows the next time they open it or hop to
  it. Touch users keep the between-taps update, which also waits while a finger is down or a modal is open.
- F5: the up-to-1 s check waits only when the person arrives at the board pages from elsewhere; folder hops never wait
  (the 2026-11-29 rule holds). Also skip the wait when the cached copy is newer than the last answer.

## Session 3 (2026-12-13): F1-F8 fixed, local only

Merged develop first (`49e5d4445`, one conflict in `board_detail_cache.js`: both sides kept, develop's
`speculative_pictures` import after the stage E block; the "until #1538" comment corrected, since #1538 merged).

Facts, each checked at source before the fix (CONFIRMED unless marked):
- Where read: the watcher's quiet test is `board_freshness.js` `is_quiet` plus the page's `busy()`; the open-time wait is
  `check_before_serving`, called from `routes/user/board-detail.js` `model()` and `routes/user/board-alt.js:26`.
- Shapes: Modern's sentence is `sentence_parts` on `controller:user/board-detail` (`controllers/user/board-detail.js:274`,
  set by Quick Phrases and the Phrase Builder), not `appState.button_list`; a finger down is `buttonTracker.buttonDown`
  (`utils/raw_events.js:1053`); dialogs are `modal.is_open()` plus `modal.board_preview_open()` (`utils/modal.js:232`,
  `:254`); scanning is `scanner.actively_scanning()` (`utils/scanner.js:634`); dwell and switch-scanning users are
  `currentUser.preferences.device.dwell` / `.scanning` (`services/app-state.js:2094`, `:2043`); an address-loaded record
  has the address as `id` and the numeric id in `_actual_id`; the change list names `entry.id || entry.key`
  (`board_detail_cache.js` `_check_revisions`); "arriving from outside the board pages" is `board_set_entry.js`
  `is_set_entry(transition)` (no `from`, or a `from` that is not a board route).
- Cross-file claims: the Modern controller's `_update_on_screen` and Basic's `refresh_copy` each run one fetch at a time
  and then call `when_quiet` once (CONFIRMED in both); the cache entry's `fetched_at` is stamped on every `set`.

Fixes:
- F1: the watcher now fetches only at a quiet moment (`refresh` is called from the quiet step), and `when_quiet` applies
  only if the moment is still quiet, the page still shows that board, and no newer change arrived; otherwise the whole
  step runs again at the next quiet moment with a new fetch. So a drawn copy is never older than a save the person made
  meanwhile, and edit mode starting during the fetch cancels the apply (`busy`).
- F2: Modern's `busy()` also reads `sentence_parts`.
- F3 (Traci's decision): `in_place_allowed` is false for dwell and switch-scanning users, so they get no in-place
  update; the answer already dropped the old copy, so the next open or hop fetches it. `is_quiet` now also needs no
  finger down, no dialog and no active scanning, read through a `signals` seam for tests.
- F4: not changed. It only applies to scanning users, who after F3 never get an in-place update, and an active scanner
  makes the moment not quiet.
- F5 (Traci's decision): `check_before_serving(cache, user, has_copy, {key, transition})` waits only when
  `is_set_entry(transition)` (folder hops never wait), and not when the cached copy is newer than the last answer (new
  `boardDetailCache.copy_age`). Pages waiting on the same check share one deadline. With no answer yet this session,
  every cached copy counts as newer (it was fetched this session), so the first open does not wait.
- F6: both pages report `_actual_id` as `actual_id`, and the watcher matches the change list against id, key and
  actual_id. The cache's listener payload is unchanged.
- F7: follows from F1: Basic's record reload (`update_on_screen` -> `refresh_copy`) now runs at the quiet moment.
- F8: `tests/unit/routes/board-freshness-wiring-test.js`: Modern's watcher starts on `activate`, waits for an empty
  `sentence_parts` and for the editor, matches by `_actual_id`, stops on `deactivate`; Basic's reloads and redraws at a
  quiet moment.
- F9, F10 (Low): not changed. F9's timer only resolves a promise; F10's Data Saver gap now works because #1538 merged.

Tests changed on this branch (branch-only tests, never merged; the specification changed with the review fixes):
- `board-freshness-test.js` "a change to the board on screen is applied at a quiet moment": the assertion that a
  change is fetched at once while a sentence is in progress now says it is NOT fetched until the quiet moment (F1 is
  exactly that change); an assertion that it is fetched once quiet was added. Its beforeEach now sets the three new
  signals to false so the existing tests do not depend on the harness's modal or pointer state.
- `board-detail-freshness-test.js` (route): two stubs added to its setup (answer 3 minutes old, copies 5 minutes old)
  so it still reaches the waiting case under F5's "copy newer than the answer" rule; its assertions are unchanged.

Runs (one build, timing-strict, filter `/board_freshness|board-freshness|board_detail_cache|board-detail-cache|
old_copy_gate|old-copy-gate|board-alt|board_set_entry|board-detail|harness/i`): 480 tests, 480 pass. The filter matches
module names, so the new wiring module was run on its own (`/wire the freshness watcher/i`): 3 of 3 pass.
Red evidence is the mutants (each puts the pre-fix behaviour back): ten mutants in one combined build, 12 of 480 plus 3
of 3 wiring tests failed, every mutant caught by its own test. The F2 mutant was hidden by the F6 one in the combined
run, so it was also built alone: its test fails ("not while sentence_parts holds a sentence"). Source restored and
compared byte for byte after each. One self-inflicted error: a mutant's text did not match after an earlier mutant in
the same file, so the first mutant build ran unmutated and was discarded.
ESLint todo gate: no new findings. Template lint: exit 0 (no template changed).

Remaining: the second adversarial round on the session 3 commits (not run here: this pass could not start a review
subagent), then Traci's OK to push and open the PR.

Old list (steps 1-5, done):
1. Tests for `board_freshness.js` (check_before_serving waits only with a cached copy and a stale answer, and at most
   1 s; is_quiet; watch: tick checks while visible, an on-screen change triggers refresh, quiet_step waits for quiet
   and drops an update once the page moved on, stop clears timers and the listener).
2. Harness: `stopBoardFreshnessWatchers` in `tests/helpers/jasmine.js` (beforeEach, with a test that it is
   registered), as the rules require for a new wall-clock poller.
3. Modern: route `model()` calls `check_before_serving(boardDetailCache, user, !!nav.memory_raw)` before
   `_model_from_cache_or_server`; route `activate`/`deactivate` start/stop `watch`; controller: extract the common
   tail of `_refresh_device_copy` into `_show_server_copy(key, merged, root_only)` and add the on-screen update that
   fetches `latest_board(key)` then `when_quiet(show)`.
4. Basic: route `board-alt.js` the same check before `serve_cached`; `activate`/`deactivate` watch; refresh with
   `old_copy_gate.refresh_copy(record, {redraw: () => when_quiet(redraw_board(board, appState).redraw)})`.
5. One Ember build, targeted `--filter` runs (board_detail_cache, board_freshness, board-set-entry, board-detail,
   board-alt, old_copy_gate), timing-strict; mutants: gap back to 4 min, no `_notify_changed`, no quiet check, no
   check before serving; then lint gates; then adversarial review.
