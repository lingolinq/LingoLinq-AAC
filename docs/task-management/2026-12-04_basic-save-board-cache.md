# Basic save, Move button and Copy board leave the board cache stale

Traci, 2026-12-04: "proceed with the cache work" (recommended answers on the Board Loading Evaluation accepted, including
"ship the Basic-save cache PR now"). Stage 6 of the evaluation, pulled ahead because it is independent of the redesign.
Branch `traci/fix/basic-save-board-cache` from develop 298e87e53. Evaluation and research: branch
`traci/docs/board-cache-evaluation`, task log `2026-12-04_board-cache-evaluation.md`. Sync/offline area: `/fix-proposal`.
No feature flag (Traci, 2026-12-04; a fix restoring intended behaviour).

## Learnings consulted (Rule 0.8)

`learnings-archive/LEARNINGS-2026-01_to_2026-09.md`: supervisor caseload prefetch reuses board_detail_cache (:728);
background prefetch keeps descendant images lazy (:3312); loading overlays are UX-only, Classic `board-alt` reads
`boardDetailCache` before `findRecord` (:3332-3337). None covers saves and this cache.

## Fact sheet

**(a) Where is the cached copy READ?**
- Basic open, `routes/user/board-alt.js:43-61`: `boardDetailCache.get(key) || get(lookupKey)`; on a hit it
  `store.push`es the cached raw and returns that record. CONFIRMED.
- Modern open, `routes/user/board-detail.js:125-149`: `boardDetailCache.get(board_key)`; on a hit (with a store record
  for the key) it re-pushes the cached raw into the store and renders from it. CONFIRMED.
- So a fresh entry that predates a save overwrites the saved store record with the pre-save board on the next open,
  in either view, for up to 5 minutes (`TTL_MS`, `utils/board_detail_cache.js:27`). CONFIRMED by reading; not yet
  reproduced in the app.

**(b) All the shapes, and every writer**
- Entry: `{key, id, raw, fetched_at, ordered_buttons, ordered_for, root_only}`, indexed in `_by_key[raw.key]` and
  `_by_id[raw.id]` (`board_detail_cache.js:52-55`, `:529-540`). `_lookup` tries both maps (`:63-66`), so
  `invalidate(x)` finds an entry by key or numeric id; `_drop` removes only the map slots that point at that entry
  (`:57-61`), so two diverged entries for one board need both identifiers dropped. CONFIRMED.
- A board record's identities: `key`; `id`, which is the address when the board was loaded by address; `global_id` =
  `_actual_id || id` (`models/board.js:203-207`). CONFIRMED.
- Writers of entries: sign-in prefetch (`:371`), the paged warm (`:1216-1262`), Modern route fills (`routes/user/
  board-detail.js:178`), Modern save and other Modern force-sets (`controllers/user/board-detail.js:3029, 5812, 6385,
  8776, 10505`). CONFIRMED by grep.
- Invalidators today: Modern edit entry (`routes/user/board-detail/edit.js:77-78`), Modern cascade list
  (`controllers/user/board-detail.js:6312-6319`), `set_speak_level` (`:10413-10414`), board delete (two files),
  revocation, `clear()`. CONFIRMED by grep.
- Not invalidating (the defect):
  - Basic save `controllers/board/index.js:260-406` (no reference to the cache; ignores `cascade_invalidations`,
    an attr at `models/board.js:193`, sent by `lib/json_api/board.rb:239-241`). CONFIRMED.
  - `edit_manager.move_button` saves the target folder (`utils/edit_manager.js:1705-1707`). CONFIRMED.
  - `copy_board` relinks boards on the server and reloads them through `reload_including_all_downstream(
    affected_board_ids)` (`utils/edit_manager.js:2805`, `models/board.js:1154-1180`), which marks store/IndexedDB
    reloads only. CONFIRMED.

**(c) Cross-file claims**
- "Modern repopulates after its own save": CONFIRMED (`controllers/user/board-detail.js:6379-6385`, force-set after the
  refetch). This PR does not change Modern.
- "edit_manager is shared by both pages": CONFIRMED (`move_button` is called from both edit pages' button actions).
- "`board_detail_cache.js` imports `persistence`": CONFIRMED (`:20`), so a hook inside the adapter would be a circular
  import.

## Proposal

**Candidate A (chosen): invalidate at each save site.** One helper in `board_detail_cache.js`,
`invalidate_board(ref)`, drops the entry under each identity the ref carries (key, id, `global_id`/`_actual_id`, for
records or plain `{id, key}` objects). Called:
1. Basic save success: the saved board, and each `cascade_invalidations` entry (as Modern does).
2. `move_button`: the target folder after its save resolves.
3. `reload_including_all_downstream`: each affected board id (covers `copy_board` and the share-approval callers).
The next open refetches from the server: correct, one extra request.

**Candidate B (rejected for now): one central hook** where the adapter's `updateRecord` resolves for a board. Covers
every client save, sync included, in one place, but needs a listener registry to avoid the circular import, still
misses server-side relinks (copy_board), and changes behaviour for Modern too. Belongs to the redesign (one store keyed by
revision), not a small fix.

**Simplest alternative rejected:** `boardDetailCache.clear()` on any Basic save. It drops every prefetched board
(home set included), so every later tap is a network fetch: it trades a stale board for slow navigation.

**Also rejected:** force-setting the saved board into the cache (Modern's approach). Basic's save response is not the
`/tree` raw shape the cache readers expect (the learning "a cache snapshot must carry every field its consumers classify
on"), and Modern refetches to get it. Invalidation is safe; repopulating can come with the redesign.

**Risks and unresolved questions**
- In-flight race (pre-existing, Modern too): a prefetch or warm page already on the wire when the save lands can still
  `set` and `_push_board_to_store` the pre-save copy afterwards; `cache_generation` only moves on `clear()`
  (`board_detail_cache.js:1210-1213`). Not fixed here; revision-keyed entries (redesign stage 3) fix it. Follow-up.
- Offline Basic save: the save resolves from the offline adapter; invalidating then means the next online open fetches
  the server copy. Unchanged from today's Modern behaviour; the offline `changed` row in IndexedDB is untouched.
- One extra network request on the next open of a just-edited board.

**Tests (red first)**
1. Basic save drops the saved board's cache entry under key and numeric id, and each cascade entry, and leaves an
   unrelated entry. Mutation: remove the call in `saveButtonChanges` -> red.
2. `move_button` drops the target folder's entry. Mutation: remove the call -> red.
3. `reload_including_all_downstream` drops each affected board's entry. Mutation: remove the call -> red.
4. Helper unit test: drops diverged key and id entries; ignores missing refs.

## Log

- 2026-12-04: worktree from develop 298e87e53; fact sheet and proposal written (above).
- 2026-12-04: red run before the fix (one build, filter `/board cache|invalidate_board/`): the 6 new tests that need
  the fix failed on their cache assertions ("the saved board is gone by address", "the relinked board is gone", the
  move_button peek, and `invalidate_board is not a function` for the helper tests); the failed-save test passed.
- Fix (commit acef50a1b): `boardDetailCache.invalidate_board` (`utils/board_detail_cache.js`, end of file, exported
  on the existing `invalidate` line); Basic save success calls `_drop_cached_copies(brd)` (board + each
  `cascade_invalidations` entry, `controllers/board/index.js`, end of file); `move_button` drops the folder after its
  save (`utils/edit_manager.js:1706`); `reload_including_all_downstream` drops each affected id
  (`models/board.js:1159`). All on existing lines or at file ends: `scripts/eslint-todo-gate.js` new=0.
- Green run (one build): 115 of 115, the 7 new tests plus the Basic save, move_button, cache, revocation and reload
  neighbours.
- Falsification: one build with two mutants in different tests. Removing the cascade drop turned the Basic save test red
  on "the folder the server changed is gone". Removing `invalidate_board(this)` in the reload left its test green:
  the board's own id is already in `affected_board_ids` (`models/board.js:1156-1158`), so the call was redundant and
  was removed (commit c83ab38c5); re-run 5 of 5 green, lint gate new=0. Restored from the commit, not from
  uncommitted work.
- Trace-to-the-read: the cache is read at `routes/user/board-alt.js:43` and `routes/user/board-detail.js:125`, on
  the next open; every drop runs when the change has resolved (save success, folder save, after the copy's server
  relink), before any later open.
- Not done here (follow-ups for the PR body): the in-flight prefetch race (pre-existing, Modern too); Basic save
  repopulating the cache instead of dropping it (redesign); an in-app check that Modern shows a Basic edit at once.
- 2026-12-04: in-app check (Playwright, scratch script, local Rails :5001; Ember from this branch on :8191 and from
  plain develop 298e87e53 on :8192; synthetic user `e2e_save_waits_basic`, re-seeded before each run with
  `app/frontend/e2e/support/users-save-waits.rb`). Flow: sign in, open the board on Modern (fills the cache), go to
  Basic in-app (no reload: a reload empties the memory cache), Edit Board, Button Settings > General, new label,
  Save, then open the same board on Modern in-app.
  - develop: save 200, server label new, entry still cached, **Modern shows the old label ("apple")**: the defect,
    reproduced (CONFIRMED).
  - this branch: save 200, server label new, entry dropped, **Modern shows the new label**.
- 2026-12-04: PR #1470 opened. Reviews of 08c29ea50:
  - **Codex (automatic) P1** "keep offline saves available to the Modern route": NOT REPRODUCED. Traced: an offline
    Basic save writes the row `changed:true`, findable by address through the `key` index
    (`utils/persistence.js:4513-4517`, `:4644-4649`); a Modern cache miss offline goes `_after_tree_failure` ->
    `_find_copy` -> `read_device_copy` -> `_serve_copy` (`routes/user/board-detail.js:663-671`, `:690-693`,
    `:733-760`). Run in the app with the browser offline before Save (same script, OFFLINE=1): develop showed the OLD
    label offline (the stale memory hit); the branch showed the NEW label from the device row.
  - **Senior-dev pass** (`/review-pr`, fresh subagent reading only the preflight DIFF_FILE;
    `REVIEWED=PR lingolinq/LingoLinq-AAC#1470 at 08c29ea50d4faab84e1f82b79c8ca701e04b13d5`): Approve with comments, no
    Critical/High. Acted on: M1 (no test needed the numeric-id lookups: new test, mutant without
    `global_id`/`_actual_id` red on "the entry only its numeric id reaches is gone"), M2 (assert the unrelated entry
    survives), L4 (reset fixtures after each test); commit a19bba6a7, 6 of 6 green. Not changed, with reasons:
    L1 (cascade list is an array of `{id, key}` hashes, `app/models/board.rb:2462`); M4 (other board saves checked:
    delete paths already invalidate; create-board-new and copy sharing save new boards with no cached copy);
    M3 (server payloads index one entry under both key and id, so a key-only diverged entry needs a rename between two
    payloads; follow-up with the redesign); M5 (same-line additions are the file's established way to keep
    `.eslint-todo` rows, as the end-of-file imports are); L2/L3 (existing file's cleanup pattern; peekAll is stubbed
    so the call schedules nothing against the store).

## Scope widened (Traci, 2026-12-04): the remaining cache work on this PR, "fully functioning and tested"

Estimate given: about 25 to 40 hours over several sessions. Each stage: fact sheet, red test first, falsified, an
in-app Playwright check on develop vs the branch, one commit series. Sync work (the shared download queue with
move-to-front and dedupe, the single device store writes, the manifest) stays with the E2E session (Traci,
2026-12-04); the stages below are the cache side and plug into that queue when it lands.

| Stage | Requirement | What changes | Depends on |
|---|---|---|---|
| A | 4 (and done) | Edits drop the stale copy | done (this PR, first part) |
| B | 4, "server says it changed" | Entries in the home, sidebar and starred sets stay valid until `GET /users/:id/board_revisions` reports a new `current_revision` (live read, `users_controller.rb:767-823`); checked at sign-in, on return to the tab, and every 5 minutes while open. Boards outside those sets keep today's 5-minute rule. | none |
| C | 1 | Entering a top board from outside a board page loads the whole set before showing it, with one loading message; folder taps inside a loaded set show no overlay, no loading page and make no request | B |
| D | 2 | At sign-in the home board and all its sub-boards load in full before liked, owned or public boards | B, C; scheduling moves into E2E's queue when it lands |
| E | instant use | A board on the device paints at once on both pages, then is checked against the server | E2E's single store for writes; the read side can land first |
| F | measurement | Time a full home-set load and taps on production (read-only) and dev | none |

### Stage B: revision-checked entries (commit 7e7f7034c)

- Facts: every age decision reads `_is_fresh` (`utils/board_detail_cache.js:48-50`, 11 readers); every board payload
  carries `current_revision` (`lib/json_api/board.rb:143`, before the lite cut at `:169`); `board_revisions` is a live
  SELECT of id and key -> current_revision for the home, sidebar and starred sets (`users_controller.rb:767-823`; the
  30-minute cache there applies only to share permissions, not to revisions). CONFIRMED.
- Red: 8 of 8 failed (`check_revisions is not a function`). Green: 332 of 332 (cache, both board routes, overlay and
  prefetch modules). Lint gate new=0.
- Falsified: no confirmation in `_is_fresh` -> red on "still served 30 minutes later" and "still confirmed"; no drop ->
  red on "the changed board is gone"; no sign-out generation guard (own build) -> red on "the old answer confirmed
  nothing". Restored from the commit.
- Known limit: a board on screen whose revision changes is dropped from memory but not redrawn until the next open
  (update in place is stage E). A non-forced `set` still keeps a confirmed entry until the next check drops it (at most
  5 minutes, as before).

### Stage C: whole set on entry, no reload on cached Basic taps, one message (commit 390670cc9)

- Facts: the Modern model waits are visible as the `board-detail-loading` substate ("Loading boards",
  `templates/user/board-detail-loading.hbs:39`); the Basic overlay is only painted when a board load takes over 200 ms
  (`services/app-state.js:1036-1068`), and its subtitle said "Loading the modern board layout" on both pages
  (`utils/view_switch_overlay.js:118`); Basic draws first and then reloads from the server on every online tap
  (`routes/user/board-alt/index.js:130-160`). CONFIRMED.
- Red: set-entry 5 of 6 (offline guard passed), wording and reload-skip 3 of 4 (the "reload" guard passed). Green: 380
  of 380 (board, cache, both routes, overlays, view switch, prefetch, jump_to_board, save). Lint gate new=0.
- Falsified (one build, four mutants in different tests): no set tracking -> set tests red; every route an entry ->
  red on "a Modern folder tap"; overlay ignores the subtitle -> both wording tests red; reload skip ignores the
  revision -> red on "the record differs". Restored from the commit.
- Baseline (Rule 11): the slow tests in the green run (board-detail acceptance 2.6 s, Speak Mode sidebar 4.6 s,
  device-copy route 1.2 s, persistence-sync 2.2 s) take the same time on develop 298e87e53. "Basic Support tap target"
  was 1.5 s on the branch and 0.4 s alone on develop; it renders static HTML and reaches no changed code (run order).

### Stage D: the home set first at sign-in (commit 9bcf83519)

- Fact: phase 1 of `_run_prefetch_pipeline` fetched the home board alone (`/tree?root_only=1`); the supervisor caseload
  pipeline reuses the same function (`prefetch_caseload_for_user`). CONFIRMED.
- Red: the pipeline order was "home root, liked root". First green run: 5 existing pipeline and caseload tests failed
  because they record every `/tree` request; one showed the caseload pipeline would also load up to ten communicators'
  whole sets. Changed the design (not the tests): only the signed-in user's own pipeline asks for the home set
  (`prefetch_for_user` passes `home_set`), so the caseload and the pipeline's own tests keep their behaviour. A test
  covers that the sign-in entry point asks for it. Green 110 of 110, no existing test changed. Lint gate new=0.
- Falsified (one build): phase 1 ignoring `home_set` -> red on "the home set, every page, then the liked board";
  `prefetch_for_user` not asking -> red on "prefetch_for_user asks for the whole home set". Restored.

### In-app check of stages B, C and D (Playwright, local stack, develop 298e87e53 on :8192 vs the branch on :8191)

Synthetic users seeded by a scratch script (not committed): `e2e_cache_modern` and `e2e_cache_basic`, each with a home
board linking to three folders. Requests for the user's own boards per phase (background library prefetch on both
builds left out):
- Basic sign-in: develop fetched the home board and each folder alone; the branch fetched the whole home set
  (`tree?offset=0`).
- Basic entering home: develop 1 request; branch 0. Basic each folder tap: develop 2 (`/boards/<id>` reload + the
  folder's tree); branch 0.
- Modern folder taps: 0 on both. Tap 6 minutes later (page clock shifted): develop re-fetched the folder (2 requests);
  branch 0, plus one `board_revisions` check. Basic, 6 minutes later: branch 0 plus the check.
- No loading message on any tap; taps 26 to 95 ms on both. The entry wait itself was not reached in this flow (the
  set was already loaded by sign-in); it is covered by the unit tests.

### Full review of #1470 at 444012f0c (fresh senior-dev pass): Request changes; findings checked by trying to disprove each

- Correction: the stage D in-app note said the entry wait "is covered by the unit tests". It was not: only the helpers
  were tested, never a route's model hook (finding H2).
- H1 holds (High): `_revision_confirmed` has no age; the route reads the cache before its background check returns;
  Modern never reloads and Basic Speak Mode skips its reload, so after an idle period the first open can show a board
  changed elsewhere, and a failing check kept confirmations for the session.
- H2 holds (High): no test drives either route's `model()`.
- H3 partly holds: re-downloading a whole set after one edit is a cost, not a defect (Medium); a set over
  `MAX_ENTRIES` 400 (`board_detail_cache.js:1274`) can never count as loaded while set loads allow 500 boards, so every
  entry waits the budget (High, rare); set loads bypassed the mobile page cap (holds).
- H4 holds, different mechanism: Basic reads the device copy first even online (`start_with_local = true`,
  `utils/persistence.js:4252`), so before this PR a Basic entry on a bad connection was instant; now it can wait 8 s.
  Basic's "server gave no answer" signal is `owner_stand_in` (`routes/user/board-alt.js:148-150`).
- M1 holds (no backoff). M3 holds: a failed page leaves `state.resume` (`board_detail_cache.js:1280`), so a later set
  load starts mid-set. M4 overstated: requests time out (8 or 20 s, `utils/extras.js:186-190`) and a warm stops after
  2 failures, so the worst case is a delay, not a stall (Low). M2, M5, M6, L1-L3 hold as written.

### Review fixes (commit dc0bd9c32, not pushed until the adversarial review is dealt with)

- Red (one build): 11 of 35 failed for the expected reasons. The two route-level entry tests also failed at first; cause
  found in the harness, not the app: the stand-in app-state was not on `LingoLinq.appState`, so the warm's
  `owner_gone` guard stopped at once (the repo rule for stand-ins, `.claude/rules/testing-frontend.md` section 5).
  With the global pointed at the stand-in, both routes' entry waits work (7 of 8; the 8th was H4, red, 8 s hold).
- Green: 448 of 448 (cache, both routes, overlays, view switch, prefetch, caseload, jump_to_board, save, device copy).
  Lint gate new=0. The Modern hop test was strengthened to require a prompt resolution (it would have passed after
  an 8 s wait).
- Falsified, two builds, 13 mutants each on its own test: lapse removed (2 tests red), single-board refetch removed,
  Basic no-answer skip removed, home-set budget removed (timed out), Basic reload decision ignoring incomplete data,
  Modern entry rule removed (hop red); backoff removed, set attempt not recorded, mobile cap removed, set load
  resuming mid-set, Modern error / device-copy / superseded guards removed (3 tests red). Restored from the commit.

### Adversarial review of the review fixes (dc0bd9c32): BLOCK. Stopped here under Rule #0.13

The adversary agent read the fix commit through `git show` (the working tree was being mutated). Each finding was
re-checked by hand before writing it down here.

- **A1 (High, CONFIRMED):** a page-limited set holds Modern entries again. `_load_set` honours `_set_attempted` only
  when nothing is in flight (`board_detail_cache.js:1412`), and the `running.then` path starts a set load without
  re-checking it (`:1425`). Modern always has its own background warm in flight at entry (`routes/user/board-detail.js`
  handleRoot + warmFullTreeInBackground), so the mark never applies there. Server pages also stop at 1 MB, so the page
  limit is reached far sooner than 100 boards a page on heavy sets (dev: almost every set).
- **A2 (High, CONFIRMED):** a set whose load fails is retried, with a hold, on every entry. The M3 change resets
  `state.failures` with the page counter (`:1234`), so a set load fails at most once per run, never reaches
  `finish(true)` and is never marked attempted. With the server silent but `navigator.onLine` true, both pages wait up
  to 8 s on every entry. The Basic H4 guard only covers a cold start: `owner_stand_in` is set only when the user route
  itself got no answer (`routes/user.js:171`). Modern has no equivalent.
- **A3 (Medium, CONFIRMED):** a background warm that resumed partway writes only its own boards to `_loaded_sets`
  (`:1235`, `:1244`), so the set can count as loaded while its root and earlier pages are gone.
- **A4 (Medium, CONFIRMED order):** both routes start the revision check and read the cache before it answers; after
  a lapse `_load_set` sees every member missing and re-downloads (Basic: the whole tree when more than 20 are missing;
  Modern: the root and its background warm), although the answer one round trip later would have confirmed them.
- Low: set membership fixed at first load (403/404 members and new folders); a backward clock jump extends
  confirmations; the 5 minutes start when the answer arrives. Pre-existing, not in this diff: `_process_roots_sequentially`
  / `_ingest_tree_response` have no generation or owner check, so a root fetched before a sign-out can be cached for the
  next person (shared-device follow-up). Test gaps: no timing assert on the refresh test; the 4-minute renewal is
  untested; no test for a second set-load failure or for A1/A2.
- Checked and fine (adversary): sign-out resets every new map; late answers are dropped by the generation checks;
  speak-as stays within one session and the server reports revisions only for viewable boards; no new cross-account
  path; no PII, auth, AI or external call; no test leaks.

**State:** commits dc0bd9c32 (fixes) and 6e8762a49 (record) are local only; the PR is at 11e87d03a (develop merged,
stages A-D before the review fixes). The fix commit improves H1-H4 but does not meet its own claims for A1/A2.

**Next steps (next session, one unit at a time, each red-first with a route-level timing assert under 1 s):**
1. A1: return `{attempted: true}` whenever `_set_attempted[key]` is set, and skip `start()` in the `running.then`
   path when it is set. Test: a 12-page set, a second entry while a default warm is in flight resolves at once.
2. A2: reset only `pages` and `resume` for set loads (keep `failures`), record a per-key failure time and do not hold
   entries for a few minutes after a failed or still-hanging set load (loading for longer than the entry budget).
   Tests: a failing page, two entries, the second under 1 s with no new page request; a hanging page, an entry after
   the budget does not wait.
3. A3: write `_loaded_sets` only from a warm that started at offset 0. A4: `_load_set` waits for an in-flight
   revision check (inside the entry budget) before working out what is missing.
4. Lows: treat a negative age as lapsed; timing assert on the refresh test; a 4-minute renewal test.
5. Then green run with the wide neighbour filter, mutants, a second adversarial pass on the delta, and only then push.

### Fixes for the adversarial findings (session of 2026-12-04 night to 2026-12-06)

- **A1 and A2 (commit 58517d759).** Facts re-checked at file:line before editing: `_load_set` skipped the attempted
  mark while a warm was in flight and `running.then` started a set load without looking at it; a set load reset
  `state.failures`. Fixes: the mark is honoured whether or not a warm is in flight, and the `running.then` path does
  not start a second set load once the set was attempted; set loads keep their failure count; a page warm records when
  it started and when a page last failed, and `_set_unreachable` stops an entry from waiting or starting a set load for
  2 minutes after a failure or once the running warm has passed the 8 s entry budget.
  - Red, A1 (one build): 3 of 3 (the route held 8 s, the util test held its 3 s budget, two entries loaded 20 pages
    instead of 10); the other 21 passed.
  - Red, A2 (one build, A2 logic removed from the commit, A1 in): 3 of 3 (the route started a second set load; the
    failed-page entry asked for pages 0 and 2 again; the hanging-page entry waited 3 s); 24 of 27 passed, so A1 green.
  - Process note: the A2 fix was written before its tests; the red run above was made by taking the A2 logic out of
    a commit holding both, so the tests were seen failing without it.
  - Test change (a test added in this PR, Rule #0.14 allows it when the specification changes): "a set load after a
    failed page starts again from the first page" now moves its clock past the 2-minute retry gap, since an entry
    straight after a failure no longer tries again by design.
- **A3, A4 and the lows.** A3: `_loaded_sets` is written only by a warm that started at page 0 (`from_start`). A4:
  `_load_set` waits for an in-flight `_revisions_check` (bounded by `wait_for_set`'s budget; the check never rejects)
  before `_load_set_now` works out what is missing. Lows: a negative age ends a confirmation, and an unforced check runs
  when the scheduled wait is longer than the 4-minute gap (clock moved back); the refresh test now asserts it answers
  in under 1 s with `refreshing`; a test covers the 4-minute renewal.
  - Red (one build): 3 of 40 failed as expected (A3 recorded the set; A4 re-fetched the members; the clock test kept
    the confirmation); the renewal test and the refresh timing passed before the fix (coverage, not defects); A1 and
    A2 tests all green.
- **Green and mutants (step 5).** Wide neighbour filter at 08f176e49: 458 of 458. Two coverage tests added
  (7644622e5): a set that fails again after the retry gap is marked tried; a failing first Modern entry asks for one
  page. Mutants, two builds (set-entry and revisions modules), restored from the commit after each:
  - Build 1 (7 of 41 red, each on its intended test): attempted mark ignored while a warm runs (route + util A1);
    failure count reset on set loads ("fails again"); budget part of `_set_unreachable` removed (hanging page);
    `from_start` removed (A3); negative age kept (clock test, first assert); 5-minute check gap (renewal test).
    **Survived:** the `_set_unreachable` check in the `running.then` path. The route test's warm fails before the
    model reaches the wait, so the top-level guard catches it. New util test: the warm's page fails while the entry
    waits on it; one page, no set load after it.
  - Build 2 (5 of 41 red): attempted check removed from `running.then` (two entries); failure window removed
    (util + route A2); A4 wait removed (A4); clock-back gap check removed (clock test, second assert).

### Second adversarial pass on the A1 to A4 delta (c9bd78bef..7644622e5): PASS, four findings, all re-checked and fixed

The adversary agent read the commits through `git show` while the mutant builds ran. Each finding was re-checked at
file:line before fixing.
- **F1 (Medium, CONFIRMED):** the A4 wait ran before `_load_set_now`'s early answers, so an entry into an attempted,
  unreachable or loaded set (and a first load, and the sign-in home set) waited for an in-flight revision check: one
  round trip, or the whole 8 s budget with a slow or silent server. Not seen by the route tests because their stand-in
  `currentUser` is null, so no check is ever started. Fix: wait only when `_loaded_sets[key]` exists and the set is not
  loaded (the one case the answer can change).
- **F2 (Low, CONFIRMED):** the deferred `_load_set_now` had no generation check, so a sign-out during the check could
  start the previous person's set load in the next session (the same gap existed in stage C's `running.then`
  follow-on). Fix: both compare `_cache_generation` captured at the start.
- **F3 (Low, CONFIRMED):** "two failures in a row" had no time limit. Fix: failures carry over into a set load only
  when the last one is under 10 minutes old (`SET_FAILURE_WINDOW_MS`).
- **F4 (Low, CONFIRMED by reading):** `_set_unreachable` used the 8 s entry budget for every caller. Fix:
  `wait_for_set` passes its budget through `load_set(key, { budget_ms })`, so the sign-in home set (30 s) waits for
  its warm.
- Red (one build): 6 of 37 failed as expected (route entry held 8 s; first load timed out; attempted set held 3 s;
  sign-out loaded the old set in full; failures 11 minutes apart marked it tried; the 30 s caller got `unreachable` at
  once). The new test for the surviving `running.then` mutant passed on the real code.
- **Green run of the F fixes FAILED (2 of 466), mutants 5 of 5 caught.** The A4 test and the F2 test failed with
  `pending.then is not a function`: the F1 line `var pending = key && ... && !_set_loaded(key)` evaluates to a boolean,
  not the check's promise (my error). Fixed in the commit below to
  `var pending = (key && _is_online() && _loaded_sets[key] && !_set_loaded(key)) ? _revisions_check : null;`, which is
  NOT yet run. Mutant build (code mutated, so not affected by the bug's path except as noted): F1 condition removed (route
  entry 8 s, first load, attempted set), F2 generation removed (sign-out), F3 window removed (failures far apart), F4
  budget ignored (30 s caller), `running.then` unreachable check removed (the new test, timed out) - each red on its
  intended test. Re-run the F2 mutant after the fix: in that build the F2 test may have been red for the boolean bug
  as well as for the mutant.

**Stopped here under Rule #0.13** (two self-inflicted errors close together: F1, then the boolean `pending`).

**RESUME HERE (next session):**
1. Wide neighbour green run at the WIP commit (must be all green; last 464 of 466 with the two failures above).
2. Re-run the F2 mutant alone (go() without the generation check) to confirm the sign-out test fails for the mutant.
3. If both are good, reword the WIP commit message (local, not pushed) to a normal fix message.
4. Then step 7 of the handoff: merge develop (3 commits behind as of 2026-12-06), push, update the PR body (stages
   A-D, review fixes, A1-A4, F1-F4, Not covered, follow-ups), check CI; ask Traci before any `@codex review`.
5. Step 8: in-app check (re-entry 6 minutes later, a set over the page limit, pages failing with the server silent).

### Resumed 2026-12-06 at Traci's request (after the Rule #0.13 stop)

- Wide neighbour filter at 5ba56c697: **466 of 466**. F2 mutant alone (go() without the generation check): only the
  sign-out test red, `complete` true (the previous set loaded in full); restored from the commit.
- A third adversarial pass was run on what had none: the F1-F4 findings themselves and their fixes
  (7644622e5..5ba56c697).
- **Third adversarial pass: PASS.** Part 1 (the F findings): F1 holds (Medium for a silent server, overstated
  elsewhere, and its suggested fix incomplete); F2, F3, F4 hold as Low. Missed by the second pass: the hang measure
  counted from the warm's start, not its last page. Part 2 (the F fixes), each re-checked at file:line:
  - **P2-1 (Medium, CONFIRMED):** the narrowed F1 wait still held a lapsed loaded set for the whole check, including
    boards no answer can restore and a silent server (Basic serves the record from the store and then waits: an 8 s
    hold every entry a minute or more apart). Fix: wait only when every lapsed member is still cached and the last
    answer named it at the same revision (`_answer_can_confirm`), and at most `REVISIONS_WAIT_MS` 1 s
    (`_settled_within`). A `_failed_within` clause first added there was dropped before the green run: untested, and
    the cap already bounds that case.
  - **Hang measure (Low, CONFIRMED):** each arriving page restarts `_warm_started_at`.
  - **P2-3 (Low, CONFIRMED):** new test for a sign-out while an entry waits on a running warm.
  - **P2-2 (Low):** the 10-minute failure window trades one edge case for another (a page that always fails, entries
    more than 10 minutes apart; or two blips 2-10 minutes apart marking the set for the session). Not changed here (it
    would be the third redesign of that rule in this PR); listed as a follow-up with the reviewer's suggestion (a
    doubling retry gap, and failure marks that expire).
  - **P2-4 (Low):** a home-set load can start after a sign-out during phase 1 of the sign-in prefetch; belongs with
    the known `_process_roots_sequentially` follow-up, added to it.
  - Test changes (tests added in this PR; the specification changed): the A4 and F2 tests now first get an answer
    naming their boards, since an entry waits only for boards the last answer named.
  - Red (one build): 3 of 41 as expected (not-named set waited 3 s; unanswered check held 3 s; slow warm counted as
    hanging); the updated tests and the P2-3 test passed. Wide neighbour filter: **470 of 470**. Mutants (one build,
    restored after): named-revision rule removed, the 1 s cap removed, the `running.then` generation check removed
    (timed out), the per-page stamp removed: each red on its own test.
- **Pushed 2026-12-06** as 549e40b8f (merge of develop b58bf1c12; only conflict the learnings archive, both kept;
  this session's lesson added there). Wide neighbour filter on the merged head: 470 of 470. Lint gate on the merged
  head: new=1, in `components/app-navbar-authenticated-inner.js` (`closeDrawerAndStartTour` never referenced), which
  came from develop's #1483; this branch does not touch that file. PR body updated (stages, review-fix table, fix
  status, Not covered, follow-up drafts). CI started on 549e40b8f. Left: step 8 (in-app check after the fixes) and a
  review covering the new commits (Codex reviews on an `@codex review` comment: ask Traci first).

### In-app check after the review fixes (step 8, 2026-12-06; branch 549e40b8f on :8191, develop baseline on :8192)

Scratch script `~/lingolinq-handoff/2026-12-05-board-cache/entry-check.js` (not committed), synthetic users from the
seed script, three entries per run after a 10 s sign-in, entry time = board's first card visible. The page-limit and
failure cases use Playwright route rewrites of `/tree?offset=N` (a 4-board seed set cannot reach 10 pages): every page
claims another page follows; every page answers 503; every page never answers.

| Scenario | Branch, Modern | Branch, Basic | develop |
|---|---|---|---|
| Re-entry 6 minutes later (page clock) | 67 ms; 1 revisions check + root + whole tree again (known follow-up) | 94 ms; 1 revisions check, no board request | Modern same downloads; Basic none |
| Set over the page limit | sign-in 14 pages (4 warm + 10 set); entries 25-36 ms, no page request | sign-in 10 pages; entries 17-42 ms, none | no set loads |
| Every page 503 | entries 23-46 ms; one page on entry 1, none after | same | similar |
| Pages never answer | entries 21-35 ms; no hold | 14-29 ms; no hold | no holds |

- No entry on the branch was held in any scenario (the A1 and A2 symptoms are gone in the app). Modern shows the
  "Loading" substate for a moment on a 6-minute re-entry on both builds (pre-existing).
- Observation: sign-in makes 3 `board_revisions` checks within about 10 s on the branch (none on develop): the forced
  sign-in check plus route opens. Light requests; listed as a follow-up, not changed here.
- First run's request filter matched usernames only and hid the checks (they use the user id); fixed and the branch
  re-entry runs repeated.
- CI on 549e40b8f: 18 passed, 4 skipped, none failed.

### The sign-in revisions checks (Traci 2026-12-06: fix here if needed)

- Correction: the step 8 note said develop makes no `board_revisions` requests at sign-in; that run's filter matched
  usernames only and hid every check on both builds, so it was not measured. Traced now (init-script trace across the
  post-sign-in reload, XHR stacks and `prefetch_for_user` calls): all three requests came from this PR's forced check in
  `prefetch_for_user` (`board_detail_cache.js` pipeline start). 1: the app on the login page starts the pipeline after
  the device choice, then the page reloads (answer discarded). 2: the reloaded app, user id `self`. 3: `currentUser`
  changes from `self` to the record id, and the pipeline guard is per id, so it starts again and forces again. Develop
  baseline: the same `prefetch_for_user` calls, no requests.
- Fix: the pipeline's check is no longer forced. A reload starts a fresh module and a sign-in after `clear()` resets the
  gap, so the check still runs at every sign-in; a reconnect inside the 4-minute gap keeps valid confirmations.
- Red: new test "sign-in asks for revisions once when the user changes from its placeholder id to its record id" got 2
  (the forced version, also the mutant). Green: wide neighbour filter 471 of 471. In the app: 2 requests (one per app
  instance; the login page's reload is develop's behaviour), down from 3.

### Does this PR stop the reload on every sub-board tap? (in-app, 2026-12-06, `cache-flow-check.js`)

| Taps (own boards' requests) | develop | branch |
|---|---|---|
| Basic: enter, each folder tap | 1 + 1 per tap (`tree?offset=0`) | 0 |
| Basic: tap 6 minutes later | 0 | 0 |
| Modern: enter, each folder tap | 0 | 0 |
| Modern: tap 6 minutes later (idle, page clock) | root + tree of that folder | **root + tree of that folder (same as develop)** |

The Modern idle case changed since the stage B-D check (which showed 0): the H1 fix ends confirmations 5 minutes after
the last check, and Modern reads the cache before the tap's background check answers. Active sessions renew every 4
minutes on board opens, so taps stay request-free; the first tap after more than 5 idle minutes fetches that folder.

### Modern idle tap (Traci 2026-12-06: fix it, only if it is real)

- Real: with a real 6 min 10 s idle (no clock shift; `REAL_IDLE=370` in `cache-flow-check.js`), the first Modern
  folder tap made a revisions check and fetched the folder again (`tree?root_only=1`, `tree?offset=0`).
- Facts: the route reads `boardDetailCache.get(board_key)` (`routes/user/board-detail.js` `_model_from_cache_or_server`),
  which treats a lapsed entry as missing, right after `check_revisions` starts the check in `model` (CONFIRMED). Entry
  shapes: fresh; lapsed and named at its revision by the last answer; lapsed and not named; no revision; missing. Only
  the second can be confirmed by the answer.
- Fix: `boardDetailCache.await_confirmation(key)` returns a promise that waits for the in-flight check (at most
  `REVISIONS_WAIT_MS`, 1 s) only for that shape, otherwise null; the Modern model waits on it before reading the cache.
  `_named_at_revision` is shared with `_answer_can_confirm`.
- Red 4 of 4 (route: the folder fetched again; util: no such function). First green run: 489 of 490, the develop test
  "two overlapping navigations: an abandoned board cannot paint over the next one" failed: an always-on promise step
  started navigation A's request a tick late, after the test's stand-in changed. Not edited (Rule #0.14); the code now
  returns null when nothing waits, so the request starts in the same turn as before. Green: 490 of 490 (filter plus
  `device copy`). Mutants: route not waiting (route test), named rule removed (not-named test, timed out), cap removed
  (cap test, timed out): each red on its own test.
- In the app after the fix (real 6 min 10 s idle): the tap made only the revisions check, no board request, 81 ms.

### Traci's expectation check (2026-12-06) and the root-only marks

Expectation: one loading the first time a top board is opened in a session (none if already instant), covering the
board and all sub-boards; after that every tap is instant with no loading message. Scratch scripts (not committed):
`seed-cache-second.rb` (a second top board, neither home nor starred: cache-second -> toys -> blocks, -> games) and
`expectation-check.js` (both views; per step: shown, loading message, own-board requests; Modern "shown" read from
`appState.currentBoardState`, Basic from the label text; the first runs matched lowercase text and mis-timed Modern).

- Found: every tap in the second set fetched that folder's tree again (no message, instant, but a download), on both
  views and on develop. Cause (CONFIRMED in the sign-in requests): the sign-in owned-roots phase caches each owned
  board root-only (`/tree?root_only=1`); the set load stores members with a bare `set()`, which keeps a fresh entry and
  its mark, so each tap ran `warm_full_tree_if_root_only`. Fix: a warm that finished the whole set from page 0 clears
  the mark on every member (`_clear_root_only`); a page-limited stop leaves the marks. Red: 1 of 2 (the guard passed).
  Green: 492 of 492. Mutant (clear on a page-limited stop too): the guard test red.
- After the fix, in the app (branch): home open and taps, the second set's first open (Modern: one loading message;
  Basic: none, it loaded under the 200 ms overlay delay), taps two levels deep, back, re-open: all instant, no message,
  no request.
- Still not meeting the expectation, after more than 5 idle minutes (page clock), Modern only: re-entering the home set
  shows the loading page while it waits up to 1 s for the revisions check (no download); re-entering the second set
  shows it and downloads the set again, because `board_revisions` covers only the home, sidebar and starred sets
  (`users_controller.rb` `board_revisions`). Basic shows no message in either case (it refreshes the second set's
  boards one by one in the background). Decision asked of Traci.
- Independent review of 26d6c530b (third-pass delta), b6b379bee, 7e1b80c5b, 549e40b8f: approve, no Critical/High;
  F1 (Medium, CONFIRMED): the deferred cache-hit branch of the Modern model lacks the `_board_nav === nav` guard the
  miss branch has; F2 (Medium): when the 1 s cap ends before a slow check, the set is downloaded again; F3-F5 (Low):
  a fresh 1 s per waiter, the per-page restamp can hold a re-entry again, a reconnect within a minute of a failed check
  starts no check. Merge 549e40b8f changed no code. Held pending the decision above (option A removes the 1 s waits).

### Within a session, open at once and check in the background (Traci 2026-12-06: "follow the industry pattern")

- Why: the 5-minute lapse on confirmations came from review finding H1 (a reviewer's judgment, not a requirement);
  Traci asked for 30 minutes, then asked for the industry standard. Research: AAC apps keep vocabulary on the device
  with the cloud as backup/sync (TD Snap's myTobiiDynavox; AbleNet guidance); ASHA and AssistiveWare: AAC must always be
  available; web practice for content like this is stale-while-revalidate (web.dev, MDN). Decision: follow it.
- Facts: develop tests pin `get()`'s 5-minute rule (`board-detail-cache-test.js:1127`) and the offline device-copy path
  (`board-detail-device-copy-test.js:361`), so `get()` is unchanged. Readers moved: both board routes (`serve_cached`),
  the Modern folder tap (`controllers/user/board-detail.js`, the id-lookup skip), phrase walk, picture reuse and the
  dashboard overlay (`peek`). `_set_loaded` counts boards present in the cache; `_refresh_members` fetches only dropped
  ones; `_fetch_board` is shared by both.
- Change: `serve_cached` returns the session copy at once; a copy past 5 minutes is left to the revisions check when the
  last answer named it, otherwise fetched again in the background. Removed: `await_confirmation`, the set entry's wait
  for the check (`_answer_can_confirm`, `_settled_within`), and so review findings F1-F3 (F1's test stays as a guard).
- Test changes (tests added in this PR; Traci's decision changed the specification): the 30-minute test (never
  committed) replaced; the three `await_confirmation` tests and "a sign-out while an entry waits for the revision check"
  removed (the wait no longer exists); "a lapsed set the last answer did not name..." and "a check that does not answer
  holds a lapsed set..." replaced by "a loaded set opened again 31 minutes later is still loaded"; the A4 test renamed
  and its first assertion now expects the set to stay loaded. No develop test changed.
- Red 6 of 6. Green: wide filter (plus dashboard and phrase) 626 of 626 after the obsolete assertion was updated.
  Mutants: no background refresh (route + util tests), set loaded by the 5-minute rule (set tests), named boards
  fetched anyway (util), Modern route back on `get()` (route tests): each red.
- In the app (`expectation-check.js`, both views, page clock): the only loading message is Modern's first open of a set
  not loaded at sign-in; every tap, two levels deep, back and re-open is instant; at +6 and +31 minutes no loading
  message anywhere, only background requests (the home set's revisions check; the second set's boards fetched again
  one by one as opened, and on Modern a few linked boards through develop's `prefetch_linked`, which still uses `get()`).
- Still open (follow-ups): review F4 (a re-entry during a slow first load can hold again) and F5 (a reconnect within a
  minute of a failed check starts no check); P2-2, P2-4 and the earlier list.

### The low findings (Traci 2026-12-06: adversarially review them; if real, fix them in #1470)

An adversary pass at 6fc6a748f (read through `git show`) found all four real and Low; each was re-checked at file:line.
- **F4:** the per-page restamp meant a re-entry while a timed-out first entry's loading was still arriving held again
  (a second loading page). Fix: `wait_for_set` marks a route entry that ran out of time (`note_entry_timeout`; the
  sign-in home set's wait, `home_set: true`, does not), and `_load_set` answers at once while that set's loading runs;
  the mark ends when the set load settles and at sign-out.
- **F5:** the unforced sign-in check obeys the 1-minute retry gap after a failed check, so a reconnect ran no check for
  up to a minute. Fix (the sync's #1229 rule): a check that failed on the network arms one reconnect skip; app-state's
  online observer calls `check_revisions(user, { reconnect: true })` on the same line; a reconnect check that fails
  again does not re-arm, and a server error does not arm.
- **P2-2:** (a) a set that never loaded, with a page that always fails and entries more than 10 minutes apart, held
  every such entry until the failure; (b) two failures 2-10 minutes apart stopped whole-set loads for the session. Fix:
  after any failure no entry waits for that set; retries run in the background after a gap that doubles per failed run
  (2 to 30 minutes, `_retry_gap`), also for the >20-missing refresh; failures no longer mark a set attempted (only the
  page limit does); a whole load clears the failure state. Set loads again reset their failure count; the 10-minute
  window (F3) is gone.
- **P2-4:** `_load_home_sets` could start the previous person's home set after an in-app sign-out during phase 1. Fix:
  `prefetch_for_user` passes `generation` into the pipeline and each home-set step stops when it moved. The older
  phase-1 single-board write stays with the E2E session's reset-at-sign-out (queue PR).
- Test changes (tests added in this PR; the approved behaviour change): "a set load after a failed page starts again
  from the first page", "a set that fails again after the retry gap..." (now "...not held for again and backs off its
  retries"), "failures far apart do not end the attempts...", "the budget ends the wait; the loading carries on" and
  the A3 test's last step now wait for the background load or expect no second wait. No develop test changed.
- Red 7 of 70. Green: wide filter (plus app-state) 887 of 889 with the A3 step then updated (cache modules 70 of 70; the
  remaining test is a develop skip). Mutants (two builds, restored after): timeout mark removed (F4), reconnect skip
  removed (F5), the no-wait-after-failure rule removed (P2-2 a, route A2, and two failure tests), generation check
  removed (P2-4), back-off made constant (backs-off test), home-set exemption removed (F4 home test): each red.

### Review of 668e0e057, 45da3c5b4, e2fefca60: REQUEST CHANGES. Stopped here under Rule #0.13

Merged develop first (3b5df55e0; learnings archive both sides; develop's one-line set-as-home change in the Modern
controller unrelated); wide filter plus copy tests on the merged head: 1100, 0 failed, 2 develop skips. Pushed.

Findings, each re-checked at file:line (posted on #1470):
1. **High, CONFIRMED:** stale-while-revalidate (45da3c5b4) lets Modern open a copy of any age; `enter_edit_mode` is
   gated only for device copies (`_blocked_on_device_copy`), and `boards_controller.rb` update has no revision check,
   so an edit from an old copy overwrites newer changes made elsewhere (an SLP editing a communicator's board edited by
   a parent hours earlier). Fix direction: an edit needs a copy that is fresh or confirmed now: re-fetch (or wait for
   the running `_fetch_board`) and rebuild `_last_raw` before entering edit mode, in `enter_edit_mode`, the edit route's
   setupController and the edit-mode collection pick. Test: cached r1, server r2, enter edit, the editor grid is r2.
2. **High, CONFIRMED:** `_fetch_board` swallows failures, so a 403/404 never drops the entry; the route no longer
   requests, so `_copy_refused` never runs; board_revisions omits non-viewable boards. A revoked board stays viewable in
   Modern until reload. Fix direction: on 403/404 (not offline, timeout or 5xx) drop the board (`_invalidate_board`)
   unless `board_kept_on_refusal` (home or sidebar board). Touches access to other people's boards: write the proposal
   and have it reviewed before editing (Rule #0 item 12).
3. **Medium, CONFIRMED:** `_named_at_revision` has no age limit; while board_revisions keeps failing, boards left to
   the check are never re-fetched. Fix: limit by the answer's age (a few REVISIONS_CHECK_GAP_MS), else `_fetch_board`.
4. **Medium, CONFIRMED (display):** offline, an old memory copy is served without `_serve_copy`'s comparison with a newer
   device row and without the device-copy edit gate. Fix: offline with a copy past TTL, go through `_serve_copy(nav)`.
5. Low: Basic fetches a stale board twice (background plus its own reload). 6. Low: a stale root-only board is served
   without its tree warm (`is_root_only` requires fresh).

Why stopped: two of this session's changes carried defects found by review after they were committed (the boolean
`pending` in F1, and these two High findings from 45da3c5b4). Rule #0.13: everything verified is committed and pushed;
the fixes above are not started.

**RESUME HERE:** 1) proposal for finding 2 (and 1) in this log, adversarial review of the proposal; 2) red tests for
1-4 (and 5-6 if cheap), fixes, wide filter, mutants; 3) in-app: Traci's expectation check again, plus an edit after a
stale open (the grid must be the server's copy) and a revoked board (gone on the next open); 4) review of the delta,
push, CI, merge. Do not merge #1470 before 1 and 2 are fixed.

### 2026-12-07: own adversarial pass on the review findings, fact sheet and proposal (Traci: proceed with the proposal)

**Own check of each finding (tried to disprove each; all at fb1f35410):**
- H1 holds. Possible disprover checked: the edit route invalidates the cache on entry (`routes/user/board-detail/edit.js:75-78`),
  but only for later visits; the editor runs on `modelFor('user.board-detail')` (`edit.js:22`), the record the parent
  route served, and a cache hit pushes the cached copy over the store record (`routes/user/board-detail.js:147-149`).
  `processButtons` rebuilds from `_last_raw` (`edit.js:61-63`); `_fetch_board`'s later answer updates the cache and the
  store, not `_last_raw`. The server update has no revision check (`app/controllers/api/boards_controller.rb:831-871`,
  no revision/updated_at test). The gate on entering edit reads only `served_from_device`
  (`controllers/user/board-detail.js:7445` -> `:10506-10507`). Before 45da3c5b4 an expired entry was a cache miss and
  the route fetched. CONFIRMED regression.
- H2 holds. Online, `blocks_view_route` returns false at once (`utils/board_revocation.js:670`), so revocation online
  depends on a server refusal of a request; `_fetch_board` swallows failures (`utils/board_detail_cache.js:1563`); the
  route's refusal path (`routes/user/board-detail.js:796-810`) runs only on its own requests. CONFIRMED regression.
  Reviewer's mechanism corrected: the server's refusal is not a 403 but a 400 "Not authorized" for `view`
  (`board_revocation.js:624-633` `real_denial`) or a 404 with an error body (`utils/board_device_copy.js:160-164`
  `board_missing`); the existing predicate is `server_refused(failures, key, id, appState)`
  (`board_device_copy.js:185-191`), which already spares home and sidebar boards and requires acting as yourself.
- M1 holds: `_named_at_revision` has no age (`board_detail_cache.js:1457-1460`); a failed check keeps the last answer
  (`:1393-1397`). M2 holds: sync never touches the memory cache (no `boardDetailCache` reference in
  `services/persistence.js` or `utils/persistence.js`); offline, a stale memory hit no longer reaches `_serve_copy`'s
  comparison with the device row (`routes/user/board-detail.js:758-767`, `board_device_copy.js:50-63`) nor sets the
  write gate. Lows 5 and 6 hold as written.

**Fact sheet:**
- (a) Where read: the Modern copy comes from `serve_cached` at `routes/user/board-detail.js:126`; the write gate is read
  at `controllers/user/board-detail.js:10507` (`_blocked_on_device_copy`, called by `enter_edit_mode` `:7445`), at
  `routes/user/board-detail/edit.js:136` (`refuse_device_copy`, direct entry and the collection edit pick), by the
  trial bar (`components/trial-bar.js:102`, `@deviceCopy` from `board-detail.hbs:626`) and the languages modal
  (`components/switch-languages.js:131`, `device_copy` from `controllers/user/board-detail.js:9880`). CONFIRMED.
- (b) Shapes of what Modern can show: server answer (fresh); memory copy fresh by age; memory copy confirmed by the last
  check within TTL; memory copy past TTL and not confirmed (new with 45da3c5b4); device row (`served_from_device`).
  Writers of the flag: `_mark_device_copy` (`routes/user/board-detail.js:833`, from `:673`), reset at `:627` and in
  `_refresh_device_copy` (`controllers/user/board-detail.js:10533`). CONFIRMED.
- (c) Cross-file claims: `served_from_device` also drives the notice "Showing the copy saved on this device"
  (`board-detail.hbs:551`), so it cannot simply be reused for an old memory copy; the trial bar and languages modal use
  their input only to gate writes (`trial-bar.js:102-103`, `switch-languages.js:131-132`); `board_device_copy.js`
  imports `modal`, so the cache does not import it; `route_refuses_local` and `is_protected_board` are in
  `board_revocation.js`, which the cache already imports (`board_detail_cache.js:1211`). `board_missing` is private to
  `board_device_copy.js`. CONFIRMED.

**Proposal:**
1. H1, chosen: an old memory copy opens for speaking only, like a device copy (#1213). The route records `nav.stale`
   (a hit whose entry `get()` no longer returns) and `_mark_device_copy(served, stale)` sets a sibling flag
   `served_stale`; a computed `copy_may_be_old` (`served_from_device || served_stale`) feeds every write gate
   (`_blocked_on_device_copy`, `refuse_device_copy`, the trial bar, the languages modal). With a connection, the gate
   shows the existing "Getting the latest version of this board. Try again in a moment." and `_refresh_device_copy`
   (generalized to either flag) fetches the board, rebuilds the grid and `_last_raw`, and clears both flags; offline it
   shows the existing "needs an Internet connection". No notice text for an old memory copy. Also clear `served_stale`
   when `_fetch_board`'s answer for the board on screen lands? Not proposed: the gate already fetches on demand.
   Alternatives rejected: (i) route reads with `get()` when the target is the edit route: does not cover Edit from the
   view (the parent model does not re-run) and loses nothing the gate does not already do; (ii) server-side optimistic
   concurrency (send `current_revision`, 409 on mismatch): the robust fix for every concurrent-edit window, including
   the pre-existing 5 minutes and multi-device edits, but a backend plus conflict-UI change: follow-up issue draft.
2. H2, chosen: `_fetch_board`'s rejection drops the board (`_invalidate_board`) when the refusal is real: a 404 with an
   error body or `boardRevocation.route_refuses_local(err, LingoLinq.appState, board_ref, { ignore_speak_mode: true })`
   (home and sidebar boards kept; acting as yourself only). The next open misses the cache and takes the route's own
   refusal path. The 404 test is copied as a small local helper unless `board_missing` can move to
   `board_revocation.js` (preferred, one definition; checked for cycles). Alternative rejected: route requests itself
   for every old uncovered copy (network-first): loses instant opens for sets outside home, sidebar and starred.
3. M1: `serve_cached` fetches in the background when the copy is not fresh by `_is_fresh` (which already counts a
   confirmation only within TTL of the last successful check); `_named_at_revision` no longer exempts a copy. A named
   board after a lapse gets one background GET per open until the check renews (deduped by `_inflight`).
4. M2: offline, `serve_cached` returns null for a copy past TTL (both routes then take their offline paths: Modern
   `_serve_copy` with `nav.memory_raw`, comparing with the device row and setting `served_from_device`; Basic its
   store/device reads, as on develop).
5. Low 5: Basic reads with `serve_cached(key, { background: false })`; its own reload after drawing is the refresh.
6. Low 6: `is_root_only` counts an old entry's mark (no freshness requirement), and `_fetch_board` keeps the mark when
   it replaces a root-only entry. Check develop tests on `is_root_only`: none (`git grep` on origin/develop tests).

**Risks and open questions:** the gate adds one "try again" step for an SLP tapping Edit on an old copy (Traci's UI
call; the alternative is auto-entering edit after the fetch, a larger change). Speak-as (acting as another user): the
refusal drop requires acting as yourself, as today's route does. A refusal while the board is on screen leaves it on
screen until the next open (as on develop). Unresolved: whether any caller relies on `served_from_device` meaning
"device row" for something other than the notice, the ordered-buttons cache and the warm skip (`:91`, `:2216`,
`:2266`); those keep reading `served_from_device` only.

**Tests (red first) and the mutation for each:** H1 route+controller: cached r1 served past TTL, Edit -> blocked with
the refresh started, after the refresh the grid/_last_raw is r2 and Edit proceeds (mutant: gate reads only
`served_from_device`). H2 util: old copy, background 400 view denial -> next `serve_cached` null; home board kept;
500 kept (mutants: drop never; drop on any error). M1 util: one success, then failing checks, at +31 min a background
GET goes out (mutant: restore the named exemption). M2 route: memory r1 past TTL, newer device row r2, offline -> r2
served and `served_from_device` true (mutant: serve stale offline). Low 5: Basic stale open makes one GET. Low 6: old
root-only entry served -> warm starts.

**Proposal review (adversary, at 1db17bc49): CHANGE before implementing. Each point re-checked:**
- F1 (High) CONFIRMED: `current_revision` hashes only global_id, grid, buttons, public, unlisted and translations
  (`app/models/board.rb:969`); a save writes name, description, picture and more. A revision-confirmed copy can carry an
  old name or picture, and a save from it reverts them (stage B made this possible). The H1 gate must use the copy's
  age (`fetched_at` older than TTL_MS), not `get()`/confirmation.
- F2 (High) accepted: a refusal for the board on screen goes through the route's existing path
  (`routes/user/board-detail.js:813-815` `device_copy_fetch_failed` -> `_copy_refused` -> `refresh()`); the cache's
  revisions check asks with `include_revoked=1` (as the sync does, `utils/board_revocation.js:179`) and drops the
  `revoked_ids` it returns.
- F3 (Medium) accepted: the gate's refresh joins the background fetch in flight (`_inflight[key]`), and `_fetch_board`
  pushes to the store only when its answer is the entry the cache kept (a newer kept entry wins).
- F4 (Medium) accepted: Low 5 dropped (Basic's reload never writes the cache, so the background fetch is its renewal).
- F5 (Medium) CONFIRMED: the 404 case also needs the home/sidebar exemption and the loaded-session-user check
  (`board-detail.js:807`), i.e. `server_refused`'s order.
- F6 (Low) accepted: one drop-on-refusal helper for `_fetch_board`, `prefetch_linked` and `prefetch_boards`.
- F7 (Low) accepted: clear `served_stale` in resetController and `_refresh_on_board_reload_key`; read the age without
  `get()` (which drops warmed-picture marks); keep the existing root-only mark in the refresh; cover the template args.
- F8 (Low) accepted for the follow-up draft: a server conflict check should key on `updated`, not `current_revision`.

**Revised plan, three units, each red-first with mutants:**
1. Edits only from a current copy: `copy_is_old(key)` (age only, no side effects); the route sets `served_stale`;
   `copy_may_be_old` feeds `_blocked_on_device_copy`, `refuse_device_copy`, the trial bar and the languages modal;
   `_refresh_device_copy` joins the fetch in flight, keeps the root-only mark, clears both flags; `served_stale` cleared
   on reset and on reload; `_fetch_board` returns its promise and skips the store push when a newer entry was kept.
2. Refusals: `board_missing` moves to `board_revocation.js` (one definition, `board_device_copy.js` imports it);
   `_drop_if_refused(key, id, err)` (session user loaded, not home/sidebar, acting as yourself, 404 with an error body
   or a real view denial) used by `_fetch_board`, `prefetch_linked`, `prefetch_boards`; a refusal for the board on
   screen notifies the Modern route (`device_copy_fetch_failed`); `_check_revisions` asks `include_revoked=1`, reads
   both answer shapes and drops `revoked_ids`.
3. M1 (background fetch whenever not fresh; `_named_at_revision` removed), M2 (offline and not fresh: `serve_cached`
   returns null), Low 6 (`is_root_only` at any age; `_fetch_board` keeps the mark).

**Unit 1 done (edits only from a current copy; F1, F3, F7, Low 6):** `copy_is_old` (age only), `nav.stale` on a cache hit,
`served_stale` set by `_mark_device_copy` and cleared on reset, on the gate's refresh and on the reload-key refresh;
`_blocked_on_device_copy`, `refuse_device_copy`, the trial bar (`or served_from_device served_stale`) and the
languages modal read both flags; `_refresh_device_copy` uses `latest_board` (joins the background fetch, uses its
answer when current) and keeps the root-only mark for an old memory copy; `_fetch_board` returns its promise, keeps a
root-only mark and pushes to the store only the copy the cache kept; `is_root_only` at any age. Red 8 of 38. Green: wide
filter plus device-copy, trial, languages, copy and gate tests: 1136, 0 failed, 4 develop skips. Mutants, two builds:
gate ignoring the flag, route not setting it, refresh not joining, pushing every answer, mark not kept, "old" by
confirmation instead of age (F1), edit page ignoring the flag: each red on its own test.

**Unit 2 done (refusals; H2 with F2, F5, F6):** `board_missing` moved to `utils/board_revocation.js` (one definition;
`board_device_copy.js` imports it); `_drop_if_refused` (session user loaded; a 404 with an error body or a real view
denial while acting as yourself) and `_drop_refused_board` (never a home or sidebar board; all identities; tells
`on_refused` listeners) run on `_fetch_board`, `prefetch_linked` and `prefetch_boards` failures; the revisions check
asks `include_revoked=1`, reads both answer shapes and drops `revoked_ids`; the Modern route subscribes in `init`
(unsubscribes in `willDestroy`) and sends a refusal for the board on screen through `device_copy_fetch_failed`, a
revoked board on screen through `refresh()`.
- Two self-inflicted errors this unit, both caught by the tests before any commit: (1) the code called
  `boardRevocation.is_protected_board` / `route_refuses_local` / `board_missing` on the module's default export, which
  does not carry them (named exports only); the TypeError was swallowed by the fetch's rejection handler, so the first
  green run failed exactly the six new tests. Fixed by importing the named functions on the existing import line.
  (2) the revoked-board test asserted a confirmation 6 minutes after the check (it lapses at 5); the test now checks at
  +4 and asserts at +8. Fact-sheet correction: "the cache already imports board_revocation.js" was true only for the
  default object.
- Red 6 of 25. Green: wide filter plus revocation/refusal tests: 1225, 0 failed, 4 develop skips. Mutants (two builds,
  re-run after the fix): no drop on the background fetch, no drop on the prefetches, revoked list ignored; home/sidebar
  exemption removed, session-user check removed, refusal test removed, route not told: each red.

**Stopped again under Rule #0.13** (the two errors above, close together). Committed locally, NOT pushed (memory: fix
code gets an adversarial review before push).

**2026-12-07, unit 3 (M1, M2), new session from the 2026-12-07 handoff:**
- First attempt at M1, as planned (fetch whenever `!_is_fresh`, `_named_at_revision` removed): the wide filter (1228 tests)
  failed one test from this PR, "Modern: a tap after more than 5 idle minutes uses the cached copy once the check confirms
  it" (`board-set-entry-routes-test.js`): the first tap after an idle sent a background board GET before the tap's own
  revisions check answered. That test encodes Traci's idle-tap requirement (2026-12-06; expectation 4.1: taps make no
  request), so it is a finding against the plan, not a test to change. The plan's "one background GET per open until the
  check renews" missed it.
- Revised M1: `_left_to_revisions_check(entry)` (the old exemption, renamed) also requires that the last check that finished
  did not fail (`_revisions_last_failed`, set on a failure, cleared on a success and by `_clear_warm_state`). Both routes
  start the check on every open (`routes/user/board-detail.js:665`, `routes/user/board-alt.js:26`), so while it works a
  changed board is dropped and the next open fetches it; while it fails, named boards are fetched in the background like
  any other old copy. That closes M1 (the finding was the check failing for good) and keeps the idle tap request-free.
- M2 as planned: offline and not fresh, `_serve_cached` returns null. Modern's miss path then runs `_serve_copy`, comparing
  `peek()` (memory at any age) with the device row (`utils/board_device_copy.js` `read_device_copy`/`newest_copy`) and
  setting `served_from_device`. Basic falls to the identity map then `findRecord` (`routes/user/board-alt.js:64-82`),
  which is what develop did when `get()` returned null for an expired copy. CONFIRMED by reading both.
- Red first, 3 of 3 new tests: M1 util (a good check, a failed one at +2, at +31 a background GET), M2 util (offline:
  served under 5 minutes, null at +6, still in memory, no request), M2 route (new test in `board-detail-device-copy-test.js`:
  offline, memory "Old memory" past TTL, newer device row: the row is served and marked as a device copy).
- PR test "serve_cached: a board the last answer named is left to the revisions check": body unchanged, renamed to add
  "while that check works".
- Develop's "an expired in-memory copy still opens, and wins over an older row" is untouched (it stubs `peek`).
- Affected modules (revisions, board set entry, device copy): 122, 0 failed. Mutants: build 1 (exemption ignoring failed
  checks; offline serving the old copy) red on M1, M2 util and M2 route; build 2 (exemption removed) red on the idle-tap
  test and the exemption test.
- Wide filter on the final code: 1228, 0 failed, 4 develop skips. Lint gate: new=1 (develop's `closeDrawerAndStartTour`, #1483).

**2026-12-07, develop merged (50facc786, local):** 5 develop commits. One conflict, not in the learnings file this time:
`app/utils/edit_manager.js`, where both sides appended an import at the end of the file (this PR's `boardDetailCache`,
develop's `copy_progress_report`); kept both, in that order, so no baselined row moves. Two auto-merged files were checked by
hand: `controllers/board/index.js` (develop: safe-area width lines; this PR: the cache drop at the end, no overlap) and
`models/board.js` (develop: a comment). #1493 (`/tree` nearest folders first) changes only the order of
`downstream_board_ids` after the root (`upstream_downstream.rb` `downstream_board_ids_nearest_first`), so the cache's "root on
page 0" assumption holds. Wide filter on the merged head: 1241, 0 failed, 4 develop skips. Lint gate new=0 (develop fixed
`closeDrawerAndStartTour`).
- Self-inflicted error (1): I ran `npm ci` with its output hidden although the merge changed no package file; the native
  `sqlite3` build fails on this machine, so `node_modules` was left incomplete and the first merged-head run never ran.
  Restored with `npm ci --ignore-scripts` then `npx patch-package` (the only postinstall step; no patch files exist).

**2026-12-07, adversarial review of units 1-3 (adversary agent, at 9313e33fa; applies to 50facc786):** nothing at
Critical or High; the unit 1 write gate, the refusal rules, M1 and M2 verified correct. Six findings, each re-checked here:
1. Medium, CONFIRMED (code path; timing plausible): a Basic save drops the cache entry (`controllers/board/index.js`
   `_drop_cached_copies`), so a `_fetch_board` started before the save landed in the empty slot as a fresh copy and was
   pushed into the store. New with this PR's background fetch. FIXED: every `_drop` records a drop number under the board's
   key and id (`_note_drop`, end of `board_detail_cache.js`); `_fetch_board` discards an answer for a board dropped after it
   started (`_dropped_since`). A counter, not a time, so a clock change cannot defeat it.
2. Medium, CONFIRMED: `board_revisions` decides revoked boards from live shares (`users_controller.rb` `board_viewable_now?`),
   `/tree` from `allowed?` (`boards_controller.rb:441`), which lags an unshare; unit 2's `refresh()` for a revoked board on
   screen fetched it again on every check. The reviewed plan (proposal review F2) asked only to drop `revoked_ids`; the
   on-screen reload was my addition. FIXED: removed; a revoked board leaves the cache and stays on screen until the next open
   (as on develop); refusals (with an error) still take `device_copy_fetch_failed`.
3. Medium, CONFIRMED by grep: no test set only `served_stale` for the languages modal or the trial bar, and none covered the
   gate's direct fetch. ADDED: the languages modal test and a `latest_board` direct-fetch test (both green: coverage, not a
   bug). NOT ADDED: the trial bar's template binding (`board-detail.hbs:626`); no test renders that binding, for
   `served_from_device` on develop either; a rendering test of the board page is out of proportion here. Follow-up.
4. Low, CONFIRMED: the two prefetch refusal handlers (unit 2) lacked `_fetch_board`'s session-generation and owner check.
   FIXED (both).
5. Low, pre-existing: Basic can enter edit mode before its after-draw reload lands. On develop the store-hit path
   (`routes/user/board-alt.js` peekAll) serves the same old record with the same reload, so the window is not new. Follow-up.
6. Low, CONFIRMED: the reload-key refresh cleared `served_stale` without checking the board on screen. FIXED on that line
   (cleared only when `model.key` still matches). The same refresh also redraws whatever board is on screen without that
   check, which is develop's code: follow-up.
- Red first: 4 of 4 (findings 1, 2, 4, 6). Affected modules: 139, 0 failed. Wide filter: 1247, 0 failed, 4 develop skips.
- Mutants NOT verified: the one mutant build (all four fixes undone) never applied its mutations. My backup `cp` put the
  route's and the controller's `board-detail.js` into one folder, `cp` refused, and the `&&` chain stopped before the edits, so
  the run (34, 0 failed) tested the real code. All files were checked afterwards: they hold the fixed code. Self-inflicted
  error (3). Next session: back up with distinct names, apply the four mutants, expect red on exactly the four new tests.
- **Mutants, done (2026-12-07, next session):** restored from git (`git restore`, then `git diff --quiet`) instead of backup
  copies; each mutation asserted its match count and was grepped in place before any test ran. Build 1 (no drop check in
  `_fetch_board`; the linked-prefetch handler without the session check; the revoked reload back; `served_stale` cleared for
  any board): red on exactly the four predicted tests (34 run, 4 failed). Build 2 (only the set-prefetch handler, located by
  its function, not by order): red on the prefetch test at the assertion "nor did the set prefetch" (11 run, 1 failed). Tree
  matched HEAD after each build.
- Self-inflicted error (2): my baseline check grepped the wrong output and missed that `board_detail_cache.js` has
  line-anchored rows; seven lines added near the top shifted four rows (gate new=4). Fixed by moving the helpers to the file
  end and keeping every other edit on an existing line; gate new=0. With error (1), that is two close together: **stopped
  under Rule #0.13** after verifying and committing these fixes.

**2026-12-07, pushed b3e557fdf (Traci's OK) and checked:** fast-forward from fb1f35410; PR mergeable; CI 18 passed, 4
skipped, 0 failed. The adversarial review and its outcome posted on #1470 as a comment review on b3e557fdf.

**In-app checks (local stack: Rails :5001, Ember :8191 from this worktree; scratch scripts in
~/lingolinq-handoff/2026-12-07-board-cache, now loading Playwright from this worktree's node_modules because the main
checkout no longer has it). Pass criteria written before each run.**
- expectation-check.js, Modern and Basic: PASS. Every step shown with no loading message except Modern's "second: first
  open" (Basic's loaded in 78 ms, so none, which the expectation allows). Home-set opens and taps at +6 and +31 min send only
  `board_revisions` (M1: named boards left to a working check). The second set sends quiet background GETs (not covered by
  `board_revisions`; known follow-up), never `/tree`.
- edit-after-old-open.js (new; the server change is the board's NAME, which `current_revision` does not hash): PASS.
  Premises held (revision unchanged by the rename; at +6 min the old name opened with `served_stale` true). First Edit: the
  "Getting the latest version of this board" warning, no edit mode, one board GET; then `served_stale` false and the model and
  grid carry the server's name. Second Edit: edit mode with the server's name on screen. Name restored afterwards.
- revoke-check.js + seed-cache-revoke.rb (new; owner e2e_cache_owner, viewer e2e_cache_viewer):
  - A, unshare while the server lags (`allows?` still true after `unshare_with`, as expected without a worker): the
    revisions answer listed the board in `revoked_ids`, but the home board's linked prefetch fetched it again within seconds
    and the lagging server served it, so it was back in memory and the next tap opened it. My prediction (gone from memory)
    was wrong: I had not counted the prefetch. Same lag mechanism as review finding 2; develop also shows the board. The drop
    itself is not observable in the app here (unit tests cover it).
  - B, server caught up (`update_available_boards` + touch; `allows?` false): the tap on the old copy at +6 min sent the
    background GET, was refused, the board left memory and the page went to the error state; the next tap also errored. PASS.
  - C, board deleted: the first tap after the delete showed the cached copy with no request, because the revisions check had
    confirmed it within 5 minutes; that check's next answer no longer named it, so the following home visit's prefetch got the
    404 and dropped it, and the next tap errored. The 404 came one open later than I predicted; showing the cached copy once
    is the accepted stale-while-revalidate behaviour.
  - Observation, NOT verified on develop: each home visit retried the refused board through the prefetches (up to 4 refused
    GETs per visit). Probably older than this PR (refused boards are never cached, so prefetch_linked asks again); follow-up
    candidate, check develop first.
- Not checked in the app: a home or sidebar board keeping its copy after a refusal (unit tests "the home board keeps its copy
  after a refusal or a 404" and "the revisions check asks for revoked boards and drops them, except home and sidebar boards").
- Servers stopped (only this session's two background tasks); ports 5001 and 8191 free.

**2026-12-07, `/review-pr` senior-dev pass (the dual-review half that was missing):** PII preflight exit 0,
`REVIEWED=PR lingolinq/LingoLinq-AAC#1470 at 97269ba8fb618e1540ac8169cfe7ab354b4308b6`. Verdict: approve with comments; no
Critical or High. Posted on #1470 as a comment review. Correction to my earlier answer to Traci: I had said the earlier
"review, request changes" was the `/review-pr` pass; it was a local review posted as a comment, with no preflight line.
- Medium (reachability partly traced): Basic has no old-copy write gate, and in Speak Mode this PR skips Basic's
  after-draw reload when the cache holds a fresh or revision-confirmed copy (`board_set_entry.js` `cached_and_current`). The
  Speak Mode PIN with action "edit" enters edit mode straight from Speak Mode (`components/speak-mode-pin.js:112`, CONFIRMED)
  without any reload (`services/app-state.js` `assert_source`, `toggle_mode('edit')`; `check_for_updated_board` needs
  `reload_token`, set only by leaving Speak Mode; CONFIRMED). Whether develop's `reload_from_server(model, false)` reached the
  server for boards not on the device is NOT traced (`BaseModel.reload(false)` does not force, `models/base.js:32-41`).
  **Correction:** adversarial finding 5 ("Basic can enter edit mode before its after-draw reload lands") was classified here
  as pre-existing. That is incomplete: in Speak Mode this PR can skip that reload entirely, so the edit can start from a
  revision-confirmed copy with an old name or picture. The PR description's "Not covered" line for it needs the same
  correction.
- Low: Modern's cache hit pushes a copy of any age into the store, which can briefly replace a newer record; writes are
  gated and the background fetch pushes the newer copy.

**2026-12-07, adversarial check of the `/review-pr` findings (Traci: "adversarially review the findings"; "if it holds, fix it in 1470"):**
- Medium HOLDS and is raised to High (a regression from develop that loses another person's edit). Disproof attempts:
  D1 reachable? YES: Basic enters edit straight from Speak Mode by long-press edit (`utils/edit_manager.js` `long_press_mode`
  -> `controllers/application.js` `toggleMode` -> `appState.toggle_mode('edit')`) and by the Edit action / PIN
  (`controllers/application.js:1262-1268`, `components/speak-mode-pin.js:112` -> `toggle_edit_mode` -> `toggle_mode('edit')`,
  `services/app-state.js:1593-1626`); neither sets `reload_token`, the only trigger of `check_for_updated_board`'s reload
  (`controllers/board/index.js:467-484`). CONFIRMED.
  D2 does a save send the old name? YES: no board serializer (the REST default sends every attribute,
  `serializers/application.js`); the server overwrites `name`, `description`, `image_url` when present (`app/models/board.rb:1932-1939`). CONFIRMED.
  D3 does develop differ? YES: develop always ran Basic's after-draw reload online; in Speak Mode `reload(false)`
  (`models/base.js:32-41`) reads the device row if there is one, otherwise asks the server (`services/persistence.js`
  `after_data` -> `check_remote`). This PR skips it for fresh or revision-confirmed copies (`utils/board_set_entry.js`
  `cached_and_current`). CONFIRMED.
  D4 session-long? YES for name, description and picture: they are outside `current_revision` (`app/models/board.rb:969`), so the
  revisions check keeps confirming the old copy. CONFIRMED.
- Low HOLDS (nothing outside the Modern page writes the cache, so Basic's reload never refreshes it), transient, covered by a
  Basic write gate; no separate fix.

**Fact sheet (Basic old-copy writes):**
- (a) Where read: the record Basic edits and saves is the store record the route returned (`routes/user/board-alt.js:43-47`
  pushes the cache copy into the store and returns it); edit-mode saves go through `editManager` on that record. CONFIRMED.
- (b) Shapes of that record: a cache copy under 5 minutes old; a cache copy older but revision-confirmed (possibly old name,
  description, picture); a cache copy older and unconfirmed (a background `_fetch_board` is on its way and pushes the newer
  copy); a store record after Basic's own reload (server or device row); a device row offline. CONFIRMED.
- (c) Cross-file claims: every Basic edit entry ends in `appState.toggle_mode('edit')` (D1). CONFIRMED. Other Basic write entry
  points open dialogs: `controllers/application.js` (edit-board-details :1279, share :1315, board-details :1518, switch-languages
  :1825, copy :416, set-as-home :1034) and `controllers/modals/board-actions.js` (privacy :42, slice-locales :54, translate :60,
  swap-images :66). CONFIRMED by grep. Which of these save the full record: ASSUMED, to be traced per entry before coding.
  Offline Basic editing is a working feature (saved locally, synced later): the gate must not refuse offline. CONFIRMED by
  design of develop's Basic route (no device-copy gate on Basic).

**Proposal:**
1. Chosen: a Basic old-copy gate, Modern's pattern. A small util (`utils/old_copy_gate.js`): online, if the board's cache copy is
   old by age (`boardDetailCache.copy_is_old(key)`) on a Basic page, refuse with the existing "Getting the latest version of this
   board. Try again in a moment.", fetch `latest_board(key)`, write it to the cache (force, root-only mark kept) and push it into
   the store (so the record Basic edits is the server's); the next tap proceeds. Offline: no gate (develop's behaviour). Called
   from `toggle_mode` when entering edit on a Basic page (covers every edit entry), and from the Basic dialog openers that can save
   the board (list to be confirmed per entry). No new user-facing text.
2. Rejected: restore Basic's after-draw reload for copies old by age. Closes it at the source for every path, but sends a request
   on taps after an idle (one per board per 5 minutes even if the result is cached), against Traci's expectation (4.1, "no request").
3. Rejected for this PR, follow-up: `board_revisions` also returns each board's `updated`, so a confirmation catches name, picture
   and description changes (both views, no request on taps). A server and sync-parser change; leaves the 4-5 minute window.
- Red tests: Basic Speak Mode, cached copy old by age and revision-confirmed: long-press edit / `toggle_mode('edit')` is refused
  online and the record becomes the server's; the next attempt enters edit; offline enters edit (no gate); a copy under 5 minutes
  enters at once; each gated dialog opener is refused the same way. Mutants: gate removed from `toggle_mode`; offline gated; age
  replaced by confirmation; refresh not pushed to the store.
- Risks: missing an entry point (mitigation: the `toggle_mode` funnel plus the dialog hubs, enumerated in review); a second tap
  for an SLP editing an old board on Basic (same UX as Modern's gate).

**Proposal review (adversary, at 4f44d9ead): CHANGE. Each point re-checked here:**
- High CONFIRMED: `_copy_is_old` is false with no entry (`utils/board_detail_cache.js:1609-1611`) and the revisions check drops
  only the cache entry, so an old copy served in Speak Mode and then dropped would pass a live `copy_is_old(key)` gate. Adopted:
  a flag on the board record (`served_stale`), set where a page serves an old cache copy into the store, cleared only by a
  server answer for that record.
- Medium CONFIRMED: Basic's reloads never write the cache, so a live cache-age gate would refuse right after a server reload.
  Adopted: the same record flag, cleared by Basic's reload when the server answered (`retrieved` after the reload started) and
  by the leave-Speak-Mode reload (`controllers/board/index.js` `check_for_updated_board`).
- Medium CONFIRMED (identity) / PLAUSIBLE (redraw): an address-loaded board is its own record (`serializers/application.js:82-94`).
  Adopted: the refresh reloads the record the page holds (`reload_from_server(model, true)`), redraws with `processButtons(true)`
  and writes the server copy to the cache (`latest_board`).
- Low CONFIRMED: `toggle_mode('edit')` also leaves edit mode and clears the sentence first (`services/app-state.js:1633-1636`).
  Adopted: gate only when entering edit on `user.board-alt.index`, before `utterance.clear`.
- Low CONFIRMED: share (`components/share-board.js`, three `board.save()`) and Clear Level Overrides (`controllers/application.js:1118`)
  save the whole board outside edit mode. Adopted: gated. Privacy, slice-locales, translate, swap-images, rename call their own
  endpoints; left out. Copy flows (old content in the user's own copy, nobody's edit lost): follow-up, not gated here.
- Low (device copies at any age, as on develop): unchanged, out of scope.

**Basic old-copy gate, built (32f025e08, test follow-up after it):** `utils/old_copy_gate.js` (`mark_copy`,
`clear_if_server_answered`, `blocks_old_copy`, `blocks_basic_edit`, `refresh_copy`). Marked by the Basic route's cache hit (the
key that actually served the copy, `served_key`) and by Modern's cache hit; cleared by Basic's after-draw server reload
(`reload_started`), the leave-Speak-Mode reload (`check_for_updated_board`), the gate's refresh and Modern's refresh push. Gated:
`app-state toggle_mode` entering edit on `user.board-alt.index` (before `utterance.clear`), `shareBoard`, `clear_overrides`. Every
edit on an existing line or at a file end (lint gate new=0).
- Red first: 9 of 11 new tests (the 2 that passed are the "must not gate" cases). Then green 31 of 31; wide filter (with the gate's
  areas added) 1452, 0 failed, 4 develop skips, 2 develop todos.
- Two problems in my own new tests, not in the fix: assertions inside `try` without `assert.expect` (lint), and a stand-in record
  missing `load_button_set`, which the application controller's level observer calls when `board` is set. Fixed without
  changing any assertion.
- Mutants (committed first, restored with `git restore` plus `git diff --quiet`, every mutation asserted and grepped before the
  build). Build 1, eight mutants: red on exactly the eight predicted tests. Build 2: clear ignoring the start time, the Clear Level
  Overrides gate removed, the gate after `utterance.clear`: red at "an answer from before the reload started (a local copy) keeps
  it", "no save", "the sentence is kept".
- Found by the mutants: the leave-Speak-Mode test's second half passed without its reload running (reassigning
  `currentBoardState` fired the real observer while the first record was still the model, and it reset the token). Fixed in the
  test (model set before the token, and the reload count asserted); mutant I now fails it at "a local answer keeps it".
- Not covered by a test: Basic's after-draw reload clearing the mark (`routes/user/board-alt/index.js`; that route's harness exits
  through `integration` before the reload). A miss there costs one extra "try again", not data.

**Adversarial review of the Basic gate code (at 32f025e08 + a46c6c97b): APPROVE, six findings, each re-checked:**
1. Medium CONFIRMED: a copy under 5 minutes old is not marked, and after the revisions check proves it changed (drops it) the
   record on screen stayed unmarked. FIXED (d1aa83276): `_check_revisions` marks the store records of boards it drops
   (`_mark_old_records`, no request). Left for Traci: an edit within the few minutes before the next check runs (Modern's
   5-minute rule; develop's Basic reloaded after every draw). Options: accept (server conflict check follow-up closes it), or a
   forced reload on entering edit unless `retrieved` is recent (one request on entering edit, none on taps).
2. Medium CONFIRMED, no data lost: when the server never answers, Basic keeps refusing with "Try again in a moment". Follow-up.
3. Low: the refresh wrote the cache without a sign-out guard. FIXED (`cache_generation()` checked).
4. Low: a synchronous throw from `reload` left the refresh lock set for the session. FIXED (calls wrapped in a promise).
5. Low: Modern marks `cached_record` but pushes into the record keyed by the raw id. Follow-up (Basic re-marks on its own hits).
6. Test gaps: board-id path ADDED; module 2's refresh lock leak FIXED; Basic's after-draw clear still untested (now noted as
   data-relevant: a wrong clear there could cost data); the share-dialog assertion is weak (the warning count catches it).
- Red first for the drop mark (1 of 1); id-path and guard tests proved by mutants. 56 of 56; wide filter 1458, 0 failed. Mutants
  (one build, four): drop mark removed, served_key by address only, sign-out guard removed, throw guard removed: each red on its
  own test.

**In-app check of the Basic gate (local stack on Rails :5003 / Ember :8193, because another session's server held :5001):**
basic-edit-old-copy.js: board renamed on the server (revision unchanged); at +6 min in Speak Mode the old name opened, marked;
Edit (the application controller's `toggleEditMode`, what the Edit menu item sends; the click itself not driven) showed
"Getting the latest version of this board", stayed out of edit mode, reloaded the record (two GETs: the record and the cache);
the record then had the server's name, unmarked; the next Edit entered edit mode. PASS.
- The first run failed "record is the server copy" with the name already updated: the harness shifted only `Date.now`, while
  persistence stamps `retrieved` with `new Date().getTime()` (`services/persistence.js` find). Measured: `Date.now` ran 6.0 minutes
  ahead of `new Date()`. A real browser keeps them equal, so the harness was wrong, not the app: the shift now moves both clock
  sources, and the app code is unchanged.

**2026-12-10: develop merged (932981715), one more fix, pushed.** Clean merge; the one shared app file (`utils/edit_manager.js`) holds
unrelated develop changes. Wide filter on the merge: 1480, 0 failed (4 skips, 2 todos, all develop's); lint new=0. Traci told of the
under-5-minutes window with a recommendation to accept and said to proceed; treated as accepted.
- Own check of d1aa83276 before the push: the gate's refresh redrew the grid whenever it settled, also in edit mode
  (`process_for_displaying` rebuilds there; its early return is commented out). Scenario: Edit refused, the connection drops,
  the next Edit is let in (offline is not gated), and the hung request's redraw discards unsaved edits. FIXED (ca85f31d6): redraw
  only after a server answer and never in edit mode (`redraw_board`, shared by both callers). Red 2 of 2; 58 of 58; two mutants,
  each red on its own test.
- Adversary review of d1aa83276 and ca85f31d6: APPROVE. One Low, not fixed: outside Speak Mode, if Basic's reload answers before
  the revisions check, the check can mark a record that is already current (one unneeded "try again", clears itself).
- Correction to the public record: the posted `/review-pr` review rated the Basic finding Medium and approved; it is High. Posted
  with the fix's review; the PR description's "pre-existing" line for Basic is replaced.

**2026-12-10, completeness check against the handoff (Traci asked for it before the merge):** develop merged again for the
`addressable` bump (#1511; `security-scan` had failed on every PR), head 8b7e70839, CI 18 passed, 4 skipped, 0 failed.
- In-app checks repeated on the final code, since the earlier runs predate the Basic gate: expectation-check.js PASS on both views (23
  steps each, slowest 114 ms); edit-after-old-open.js PASS; basic-edit-old-copy.js PASS; revoke-check.js as before.
- "While a home board stays" (handoff step 4), until now only unit-tested: home-stays-check.js PASS. The viewer's home board was the
  owner's private board; access removed mid-session; the server answered 400 on all three reopens (+6, +12, +18 min) and the board
  stayed on screen and in memory.
- PR description: four functions it cited no longer exist (replaced when the waits were removed), the removed 1-second wait was still
  listed as Fixed, and the dashboard overlay follow-up was missing. Corrected; every cited name now exists at HEAD.

**RESUME HERE (2026-12-10):** check CI on the pushed head; merge #1470 when Traci says so; then the note to the Off Sync E2E session
(changed download points) and the Priorities artifact. The older resume note below is done.

**RESUME HERE (2026-12-07, after the review fixes):** 0) DONE: mutants. 1) DONE: review posted. 2) DONE: pushed, CI green. 3) DONE: in-app checks (above). Left from 4). 1) post the adversarial review and its outcome on #1470 (memory:
always post reviews; the six findings and what was done, above). 2) push with Traci's OK (never force), check CI and
mergeable_state. 3) in-app checks from the handoff (expectation-check.js both views; edit after an old open shows the server's
version; a revoked board leaves on the next open). 4) PR description: the review-fix table (units 1-3 and these fixes), the
follow-ups (trial-bar binding test, Basic edit before its reload, the reload-key redraw without a key check, the server
conflict check keyed on `updated`, and the handoff's section 7 list). 5) merge, the Priorities artifact, the note to the
Off Sync E2E session (download points changed: `_fetch_board` returns its promise, discards answers for boards dropped
while on the way, drops refused boards; `latest_board`; `on_refused`; the check asks `include_revoked`).

Older resume note, kept for history:  1) unit 3: M1 (`serve_cached` fetches whenever `!_is_fresh`; remove `_named_at_revision`), M2 (offline
and not fresh: `serve_cached` returns null so both routes take their offline paths; red test: memory r1 old, newer device
row r2, offline -> r2 served and `served_from_device`); red first, wide filter, mutants. 2) adversarial review of the
unit 1-3 code (5a5a11ce8 onward). 3) push, CI, in-app checks (Traci's expectation; edit after an old open shows the
server's version; a revoked board is gone on the next open). 4) merge only after all of that.
