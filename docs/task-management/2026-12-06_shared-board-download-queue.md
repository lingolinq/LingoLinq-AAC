# Shared board download queue (offline sync + online board loading)

Started 2026-12-06. Branch `traci/feat/shared-board-download-queue` from `origin/develop` (a8d1b642b).

## The ask

One download queue for boards, used by the offline sync and by the online board cache (PR #1470), so the two never
fetch the same board twice and the board a person is looking at always comes first. Plan of record: section 12 of
`docs/task-management/2026-11-15_offline-sync-research-proposal.md`; ownership confirmed by Traci 2026-12-04. No
feature flag (Traci 2026-12-04). Sync work, so the `/fix-proposal` discipline applies: fact sheet, red test first.

Requirements (Traci, relayed by the Cache session 2026-12-04):
1. At sign-in the home board and ALL its sub-boards load in full first.
2. Opening a board moves it and its sub-boards to the front.
3. Never fetch a board that is already saved or already downloading (dedupe across key and id).
4. Nearest folders first (the server sorts descendants by global id today, `upstream_downstream.rb:129`).
5. The saved copy changes only on an edit or a server change, keyed by `current_revision`.
6. One store (IndexedDB, shared with sync).

From the Cache session's interface note (2026-12-06): the queue must route `board_detail_cache.js`
`_warm_tree_pages`, `_load_set_now`'s `start()`, `_refresh_members`, and the prefetch pipeline
(`_run_prefetch_pipeline` / `_process_roots_sequentially`), and should close two races they listed: a page on the
wire when a save lands can restore the old copy (fix: revision-keyed writes), and no generation check across an
in-app sign-out.

## Learnings consulted (Rule 0.8)

- 2026-12 archive: mark work as in flight synchronously before starting it (dedupe set in a `.then` lets a duplicate
  in); count writers, not paths (`utils/sync_write_drain.js` `track_eventual_write`); idle limits, not age limits.
- 2026-11 archive: a queue worker that resolves an item must also continue or count itself out (`store_url`
  cancelled-item freeze; drop in a loop, not recursion); a cancel is the sync id, not one flag; SPA sign-out does not
  reach `utils/persistence.js` `clear_user_state`, so per-user state is cleared from `services/app-state.js`; the
  adapter runs the UTILS persistence copy; do not add lines above the `.eslint-todo` baseline in
  `services/persistence.js` (new methods go after the last baseline row).

## Log

- 2026-12-06: worktree created; code maps of the sync walk (develop) and of #1470's cache call sites started.
- 2026-12-06: cache-side map of #1470 (head 8261c4094) received; key claims re-checked by hand:
  - CONFIRMED `upstream_downstream.rb:111-129` (develop): the code groups closer descendants first, then
    `downs.uniq.sort` sorts the list as strings, so `/tree` pages come in global-id text order, not nearest-first.
    Requirement 4 (nearest folders first) needs a server-side order; the stored list's sorted form is also what
    `downstream_ids_changed` compares, so the order must be computed for `/tree`, not stored differently.
  - CONFIRMED `board_detail_cache.js:711-719` (#1470): `prefetch_linked` deletes `_inflight[lookup]` without checking
    the entry is its own; same pattern at 759/766 (per map).
  - CONFIRMED `board_detail_cache.js:1512-1520`: `_load_home_sets` captures no generation; `_index` (52-55) keys by
    both key and id, but `_inflight` is keyed by the raw lookup string, so key and id requests for one board are not
    deduped; Basic warms with `lookupKey` (`board-alt.js:58`), which can be the numeric id.
  - Per map (not re-checked yet): the route's own cache-miss requests (`routes/user/board-detail.js:242, 275`) bypass
    `_inflight`; the cache writes memory + Ember Data only, never IndexedDB; `/tree` pages are 100 ids / 1 MB;
    `prefetch_all` has no callers outside tests.
- 2026-12-06: sync-side map (develop) received; re-checked by hand:
  - CONFIRMED `services/persistence.js:2945`: the "100-board cap" is a threshold: under 100 stale ids the sync
    batch-fetches 25 at a time; at 100 or more it skips batching and fetches one board at a time.
  - CONFIRMED `utils/board_download.js:34-36` + `utils/persistence.js:4370`: `join_download` slots are
    `'board_' + id_or_key + '#' + identity`, so an id request and a key request for one board download twice.
  - CONFIRMED `services/persistence.js:3403`: `active_board_threads > n_threads` (n + 1 threads run).
  - CONFIRMED: the sync service defines no `clear_user_state` (only a comment at `:5093`); app-state's sign-out
    (`services/app-state.js:2254`) drops follow-up syncs but nothing cancels a RUNNING sync.
  - Per map (not re-checked yet): the utils copy's `sync`/`sync_boards` is a diverged copy that does not run (the
    Proxy forwards `sync` to the service); the adapter's writes use the utils `store_eventually`; two eventual-store
    tickers (services `:677`, utils `:670`) plus the batch path's direct `store` at `:2974`.

## Interface draft v1 (2026-12-06; NOT final; shared with the Cache session for comment)

New module `app/frontend/app/utils/board_download_queue.js` (a module singleton, so it sits outside the
`.eslint-todo` baseline in `services/persistence.js`). One scheduler for every board download, sync and online.

Entry points:
- `request(lookup, {lane, generation})` returns a promise of the board JSON. `lookup` is a key or an id; both
  resolve through one alias map (filled from every response and from buttons' `load_board.{id,key}`), so key and id
  requests share one download. The in-flight mark is set synchronously, before any `.then` (2026-12 learning).
  A second request for a queued board joins it, and moves it up if its lane is higher.
- `request_set(root, {lane})` queues a set: the root, then each `/tree?offset=N` page as its OWN item, so a
  foreground request can run between pages.
- `promote(root)` moves a board and its queued sub-boards to the front (opening a board, entering a set).
- `invalidate(id_or_key)` stamps the board; any answer to a request SENT before the stamp is not committed
  (closes #1470's "a page on the wire when a save lands restores the old copy"). Called from the save paths that
  already call `invalidate_board`.
- `reset(reason)` at sign-out: bumps the generation, rejects everything queued, and marks in-flight answers as not
  to be committed. Called from `services/app-state.js` `clear_user_state` (the path sign-out actually reaches).
- `note_board(json)` registers key, id and `current_revision` from any board JSON a caller already has.

Lanes (highest first): 0 the board on screen (route cache miss), 1 entering a set / the home set at sign-in,
2 tap and drawer prefetch, 3 the offline sync walk, 4 background prefetch phases.

Concurrency: one pool shared by every caller (replaces the sync's `n_threads` and fixes its off-by-one), with one
slot always kept free for lanes 0 and 1, so the route's 1 s and set entry's 8 s budgets are not spent waiting
behind sync. Time spent waiting in the queue is reported separately from time on the wire (so #1470's
`_warm_started_at` hang measure does not count queue waits as hangs). This is also plan item 1.1's "one batch slot
per device"; the sync's batch request (`/users/:id/boards?ids=`) becomes one item whose ids are each deduped.

Commit: the queue never writes. Each answer passes one commit gate (same generation, not invalidated since the
request was sent, `current_revision` not older than what is held), then goes to the caller's writer: the sync's
device writes stay behind `track_eventual_write` (2026-12 "count writers, not paths"); the cache keeps its memory
maps. Skips: a board whose `current_revision` already matches the device copy is never fetched (requirements 3, 5).

Server: `/tree` pages come in global-id text order (`upstream_downstream.rb:129` sorts away the nearest-first
grouping). Nearest-first (requirement 4) needs `/tree` to order by depth from the root at request time; the stored
sorted list stays as is (`downstream_ids_changed` compares it). Separate small server PR; older clients ignore order.

Open questions for Traci (recorded, not decided):
1. Online loads saved to the device: requirement 6 says one store. Should a board someone only BROWSED online also
   be written to the device database (so sync skips it later), or only boards the person syncs? Browsing public
   boards would then leave copies on shared devices.
2. PR split (proposed): (a) queue module + adapter `join_download` routed through it + sync walk on its pool +
   sign-out `reset` (plan 1.1's slot, the off-by-one); (b) server nearest-first `/tree`; (c) the Cache session routes
   its call sites in `board_detail_cache.js` once (a) is on develop (they own that file).
- 2026-12-06 Traci decided open question 1: NO. A board someone only browses online is NOT written to the device
  database; only boards the sync saves (the person's own and chosen boards) go there. The queue's online answers
  stay in the cache's memory only.
- 2026-12-06 Traci: this session takes PR 3 too (routing board_detail_cache.js's downloads through the queue), starting
  only after #1470 merges. Order: PR 2 (server nearest-first /tree), PR 1 (queue + sync), PR 3 (cache routing).
  Cache session told; stage E stays theirs.

## PR 3 constraints from the Cache session (2026-12-06; re-read #1470 at merge, these spots may still change)

Keep in board_detail_cache.js when routing through the queue:
- Budgets: wait_for_set holds a route at most 8 s (SET_ENTRY_BUDGET_MS); sign-in home set 30 s (HOME_SET_BUDGET_MS);
  both pass budget_ms via load_set(key, {budget_ms}) into _set_unreachable. Lane 1 + reserved slot must fit.
- Hang measure: _warm_started_at[key] restamped on every arriving page; hanging only when nothing arrived for longer
  than the caller's budget. Queue wait must not count as wire time.
- Failure rules: page failure stamps _warm_failed_at; no hold/start for 2 min (SET_RETRY_GAP_MS); two failed set
  loads in 10 min (SET_FAILURE_WINDOW_MS) mark the set attempted (_set_attempted); page-limited sets marked attempted.
- _loaded_sets written only by a warm that started at page 0 and finished whole; the same moment clears the
  root-only mark on every member (new in #1470).
- Generation guards (_cache_generation) in _load_set's deferred step and the running.then follow-on.
- Revision waits: REMOVED in #1470 45da3c5b4 (see below); no lane needed.
Update 2026-12-06 (Traci; #1470 commit 45da3c5b4): the 5-minute lapse no longer holds a board open. Following the
stale-while-revalidate pattern (AAC vocabulary must always be available), `serve_cached` returns the session copy at
once at any age; a copy past 5 minutes is left to the revisions check when the last answer named it, otherwise it is
fetched again IN THE BACKGROUND and replaced for the next open. The 1 s waits (await_confirmation, the set entry's
wait) and review findings F1-F3 are gone; `get()` keeps the 5-minute rule for other readers. For the queue: that
background re-fetch is a new download call site; it belongs in a low lane (never ahead of a board on screen), and
its answer must pass the same commit gate (a save after it was sent wins).
Update 2026-12-06 from the Cache session (#1470 head 6fc6a748f): removed await_confirmation, _answer_can_confirm,
_settled_within, REVISIONS_WAIT_MS; _load_set_now merged back into _load_set. New `serve_cached(key)` (session copy at
any age) and helper `_fetch_board(cache, k)` (GET /api/v1/boards/:key, shared _inflight, owner + generation guards):
the background re-fetch, also used by _refresh_members for dropped members. Route `_fetch_board` in lane 4 (never
blocks a screen). `_set_loaded` counts members present at any age; `get()` keeps the 5-minute rule (incl.
prefetch_linked). Budgets, hang measure, failure rules, _clear_root_only and the running.then guard unchanged.
Update 2026-12-06 from the Cache session (#1470 head e2fefca60): failures no longer hold entries; set loads retry in the
background after `_retry_gap(key)` (2 min, doubling per failed run via `_failed_runs`, cap 30 min), and the >20-missing
refresh in `_refresh_members` obeys it; only the page limit sets `_set_attempted`; SET_FAILURE_WINDOW_MS is gone.
`wait_for_set` calls `note_entry_timeout(key)` when a route entry times out (not the home set); `_load_set` then answers
at once while that load is in flight. `_check_revisions(user, {reconnect: true})` may skip the 1-minute retry once after
a network-shaped failure. `prefetch_for_user` passes `generation`; `_load_home_sets` stops when it moves. Still
unguarded: the phase-1 root write, left to the queue's `reset` at sign-out. Route the background retries in lane 4.
- 2026-12-07: PR 2 (#1493, /tree nearest-first) merged. For PR 3: the cache evicts oldest `fetched_at` first
  (`_bound_entries`, MAX_ENTRIES 400), so with nearest-first pages the root's own folders are the first evicted in
  sets over 400; consider refresh-on-read or keeping the open set's direct folders when routing the cache.

## PR 1 fact sheet (2026-12-07; develop at 717c1f499 merged in)

(a) Where board downloads are READ / started
- CONFIRMED `utils/persistence.js:4365-4369` (adapter `DSExtend.findRecord`, utils copy, the one the adapter runs):
  every Ember Data board load (`store.findRecord('board')`, `record.reload()`) ends in
  `join_download('board_' + id_or_key, late_started.token, ajax)`; the caller is answered 'timeout' after
  `find_limits.caller_ms` (15 s) from when findRecord was CALLED (`:4358-4364`), while the one long attempt
  (`board_transport_options`, 60 s) keeps going and a late answer is stored by `store_late_board`.
- CONFIRMED `utils/persistence.js:4392`: that path writes EVERY board it loads to the device (`store_eventually`),
  including boards opened online (Basic falls back to findRecord). This predates the queue; see question Q1.
- CONFIRMED `services/persistence.js:2763, :2782`: the sync's `board_lookup` loads with `findRecord` then
  `record.reload()`, so single-board sync downloads pass through the adapter join point above.
- CONFIRMED `services/persistence.js:2953-2975`: the sync's batch (`/users/:id/boards?ids=`, 25 ids) calls
  `next_batch()` once per board written, so one answer can start up to 25 further batch requests (plan 1.1).
- CONFIRMED `services/persistence.js:3400-3424`: `n_threads` 6 mobile / 10 desktop / 1 under sync_testing;
  `active_board_threads > n_threads` lets n + 1 walkers run; the counter is shared by every sync on the device.

(b) Shapes
- A lookup is a board key (`user/name`), a global id (`1_23`), a shallow-clone id (`1_23-1_5`) or a `my:` key; the
  same board can be asked for by key and by id in one session (CONFIRMED join_download slot is the raw string,
  `utils/board_download.js:36`; sync joins aliases only after an answer, `services/persistence.js:2972-2973`).
- Identity: a download is shared only under the same token + acting user (`utils/board_download.js:34-38`,
  `utils/request_identity.js`); an answer under another identity is never handed on (`utils/persistence.js:4374`).
  The queue must keep this: dedupe key = (board identity, request identity).
- Writers of board downloads during a sync: adapter join point, the batch path. Online (#1470, not on develop): six
  cache call sites plus the route's two (PR 3).
- Sign-out: `services/app-state.js:2254` clears the cache and drops FOLLOW-UP syncs; nothing cancels a running sync
  (CONFIRMED; the service has no `clear_user_state`, only a comment at `services/persistence.js:5093`).

(c) Cross-file claims checked
- CONFIRMED `models/base.js:32-41`: `reload(ignore_local)` calls `_super()` with no arguments, so adapterOptions cannot
  carry a lane through `reload()`; the sync will tell the queue the lane by board before it loads (`expect`).
- CONFIRMED the adapter's `findRecord(store, type, id)` ignores the snapshot (`utils/persistence.js:4246`).
- ASSUMED (not load-bearing yet; check before U3): the utils copy's `sync`/`sync_boards` never runs.

## PR 1 proposal

Diagnosis: no shared scheduler; dedupe by raw string; no priority; sync batch fan-out; n + 1 walkers; sign-out leaves a
running sync downloading. All CONFIRMED above.

Candidates:
- A (chosen): `utils/board_download_queue.js` owns every board GET slot. Alias map (key and id from every answer) +
  identity for dedupe; lanes 0-4; pool of 6 mobile / 10 desktop with 1 slot reserved for lanes 0-1; `expect(lookup,
  lane)` hints; `invalidate(lookup)` stamps; `reset()` generation. The adapter's join point becomes `queue.request`;
  the caller's 15 s answer timer starts when the request LEAVES the queue (otherwise a sync request waiting behind
  others would be answered 'timeout' and parked for nothing). Sync walkers stay as they are; their downloads wait for
  queue slots.
- B (simplest, rejected): extend `join_download` with an alias map and a sign-out generation only. Fixes duplicates
  and sign-out, but not "the board you open goes first" (requirements 1 and 2) or the batch fan-out.
- C (rejected for PR 1): let the queue drive the sync's walk (to_visit list inside the queue). Largest change to sync
  semantics (parking, cancel, picture judgments); not needed to meet the requirements.

Units (one coherent change each, each with its own red test and falsification):
- U1 queue module alone (alias + identity dedupe, synchronous in-flight mark, lanes, reserved slot, promote, wait vs
  wire time, invalidate gate, reset). Unit tests only.
- U2 adapter join point through the queue; default lane 0; sync hints lane 3; timer starts at dequeue; identity rule,
  late store and counters unchanged.
- U3 sync batch through the queue as one item at a time per device, `next_batch` once per response (plan 1.1).
- U4 sign-out: `queue.reset` from app-state `clear_user_state`, and cancel a running sync there (Q2).
- U5 the walker off-by-one (`>` to `>=`), measured with the #1371 harness.
- Not in PR 1: lifting the 100-board threshold + time budget (plan 1.1 rest), after U3's measurements; PR 3 cache.

Risks: (1) answer timing: sync requests now wait in the queue; the dequeue-start timer keeps the 15 s rule meaning
"time on the wire". (2) Reserved slot: a foreground board never waits for sync, but sync on mobile drops from 7 (today,
with the off-by-one) to 5 concurrent boards; measured before/after. (3) Alias errors: a wrong key-id pair would serve
one board as another; aliases come only from server answers (`key` and `id` of the same board JSON), never guessed.
(4) Two persistence copies: only the utils adapter copy is changed for single boards; the service copy's batch for U3.

Questions not resolved:
- Q1 (Traci): today the adapter saves every board it loads to the device, including boards browsed online in Basic.
  Her 2026-12-06 decision says browsed boards stay off the device. Change this existing behaviour in this PR, a later
  one, or leave it?
- Q2 (Traci): cancelling a running sync at sign-out: the next person's session starts clean, but a sync interrupted
  that way shows as cancelled in the previous person's log. OK?

Tests and the mutation each must fail on: U1 key-then-id requests share one download (mutant: slot by raw string);
an in-flight mark set in a `.then` lets a duplicate in (mutant: async mark); lane 0 runs before queued lane 3 with all
non-reserved slots busy (mutant: no reserved slot); `invalidate` after send drops the answer (mutant: no stamp check);
`reset` rejects queued and drops in-flight (mutant: no generation check); different identity never joins (mutant:
identity dropped from the key). U2-U5 tests are written with each unit.

## U1: the queue module (2026-12-07)

- `app/frontend/app/utils/board_download_queue.js` (`create_queue`), tests in
  `app/frontend/tests/unit/utils/board-download-queue-test.js` (13). Written test-first against the proposal's API; a
  new module's "red" is an import failure, so the proof each test can fail is the mutant pass below.
- Green: 13/13 new + the 9 existing `board download` tests (one test build, `--filter "Utility | board download"`).
  eslint clean on both files.
- Falsified, each mutant built and run alone: raw-string slot (no aliases), in-flight mark set in a `.then`,
  identity dropped from the slot, no reserved slot, no lane bump on rejoin, `promote` no-op, `on_start` at enqueue,
  no invalidate check, no generation check, a failure that keeps its slot, hints ignored. All 11 turned their own
  test red; module restored from my copy and re-run green.
- Not wired to anything yet (U2 onward).
- 2026-12-07 adversarial review of U1 (edb24cf0b): 6 findings, each checked against the module and all real:
  (1) a lane hint never expired (after one sync, opening your own board waited behind the sync); (2) lanes 0 and 1
  shared the reservation, so a set entry could take the screen's slot; (3) one refetch only, so a second save during
  the refetch was missed; (4) 9 mutants survived the 13 tests; (5) wall clock; (6) a download that never ends keeps its
  slot (not reachable: every current download has a 60 s limit; U3's batch must have one too).
  Fixes: hints used once; `reserved: {screen, entry}` (lane 0 alone / lanes 0-1; the rest use slots minus both);
  saves ordered by a counter, not a clock (a save takes the next number, a send records the current one), refetch
  while a save is newer than the send, at most 3, then `{error: 'invalidated'}`; 11 new tests for the gaps.
  Red: the new tests against the old module all failed, but only because it could not read the new `reserved`
  shape, so that run proves nothing per finding; the per-fix proof is the mutant pass. Green 33/33 (24 queue + 9
  join). Mutants, each built and run alone, all red on their own test: hint kept, entry may take screen slot, sync
  may take entry slot, refetch once only, no refetch cap, `>` to `>=` (save before send refetches), unguarded on_start,
  joiner's on_start dropped, forget without identity check, reset keeps entries, promote may demote. Restored
  byte-identical (cmp).
- 2026-12-07 adversarial check of the U1 fixes (fe781856a). Verified myself:
  - CONFIRMED `board_download_queue.js:145-153`: a hint is deleted only when a NO-LANE request creates a NEW entry;
    a request that joins (returns at :151) or names a lane leaves it, so finding (1) can recur once U2 wires expect().
  - CONFIRMED `:70`: note_alias copies `hints[key]` to `hints[cid]` without deleting `hints[key]`, and every answer
    calls note_board (:117), so a used hint comes back.
  - Per review (not yet re-checked by me): a lane-0 request joining during the last refetch gets 'invalidated' (Low);
    with slots=2 and reserved {1,1} the floor empties the entry reservation (unreachable at the planned 6/10);
    `reserved: <number>` silently means none; at 6 slots sync gets 4, not the 5 the proposal's risk note says;
    surviving mutants: dropping the save-mark copy in note_alias (:71), removing the Math.max floors,
    MAX_REFETCH=2 (cap test checks `<= 4`), consume-on-join untested; the "count, not clock" test duplicates :118.
    PLAUSIBLE Low: a save under a board's new key after a rename is missed while answers carry the old key (U2 should
    invalidate by id).

## STOP (Rule 13), 2026-12-07

Three self-inflicted errors in U1's verification (a wrong `--filter` regex that matched nothing, a leftover clock line
that failed lint, a test that observed a rejection too late) plus a fix (one-shot hints) that needed a second
correction. Committed and verified: U1 module + its first review's fixes (fe781856a; 33/33, 22 mutants caught).

RESUME HERE, in order:
1. Re-decide whether `expect()` hints are worth keeping. Two review rounds found defects in them. Alternative: no
   hints; the sync passes its lane explicitly, which needs a path around `BaseModel.reload` (models/base.js:32-41 calls
   `_super()` with no args): the sync calls the queue-aware adapter fetch directly, or reload forwards an options
   object. Write both candidates in the proposal before coding.
2. If hints stay: consume on ANY request for the name (join or explicit lane); move, not copy, in note_alias; a test
   for each that fails on its mutant.
3. Tests that kill the surviving mutants: note_alias save-mark copy, the floors, MAX_REFETCH exact, consume-on-join;
   drop or rewrite the duplicate "count, not clock" test.
4. `reserved`: reject or normalize a number; cap screen+entry at slots-1; fix the risk note (sync gets 4 of 6).
5. Decide the joiner-after-cap case (restart the entry for joiners, or U2 retries once).
6. Adversarial check of those fixes, then U2.
Traci decided 2026-12-10:
- Q1: the adapter's existing save of browsed boards to the device is stopped in a SEPARATE PR after the queue; PR 1
  leaves it alone.
- Q2: yes, sign-out cancels a running sync (U4); it shows as cancelled in that person's sync log.
- The branch is pushed as a backup; no PR yet.
2026-12-10: develop merged in (clean). Overlap with #1490 is one line in each persistence copy
(`capabilities.storage.fix_url(storage.local_url)`), not in any path the queue touches.
