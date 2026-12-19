# A board saved while its tree page was on the way gets its old copy back (2026-12-16)

Branch `traci/fix/tree-page-stale-copy`, from develop 1a18f3704. Found by the 2026-12-15 adversarial review of the
offline sync handoff (`~/offline-sync-handoff/NEXT-SESSION-sync-after-1528.md`, section 0). Process: `/fix-proposal`.

Learnings consulted: `learnings-archive/2026-12.md:219` (Basic save board cache). It already names this gap ("A
prefetch page already in flight can still store a pre-save copy afterwards ... revision-keyed entries are the fix").
Fact (c) below shows revision-keyed entries do not close it.

## What a user sees

On Basic, a person opens a folder and edits it, and the edit saves. A page of that folder's set, requested before the
save, arrives after it and puts the board's pre-save copy into the cache and the store. Reopening the board shows the
old version. The copy counts as current, so editing it again is allowed, and that save sends the old buttons: the
first edit is lost on the server. It lasts until the next revisions check (at most 2 minutes while boards are opened)
drops the copy. Most likely on a slow connection or a big set, where a set loads in several 1 MB pages one after another.

## Fact sheet

### (a) Where the late copy is read

- CONFIRMED `utils/board_detail_cache.js:1310-1325`: `_warm_tree_pages` stores each page's boards with `cache.set` and
  pushes each into the store with `_push_board_to_store`, with no check that the board was dropped while the page was
  on the way. `_ingest_tree_response` does the same (`:403-416`) for the sign-in and caseload prefetch
  (`/tree?root_only=1`, called at `:379`).
- CONFIRMED `controllers/board/index.js:394, 1861-1864`: a Basic save drops the board's cached copies
  (`invalidate_board`) after the save answers. It writes no new copy.
- CONFIRMED `board_detail_cache.js:517-547`: `set` without `force` keeps an existing fresh entry; with no entry it stores
  the given copy with `fetched_at = now`.
- CONFIRMED `routes/user/board-alt.js:42-58`: the next Basic open reads `serve_cached`, pushes that copy into the store and
  marks the record with `mark_copy(record, copy_is_old(...))`.
- CONFIRMED `board_detail_cache.js:1637-1641`: `_copy_is_old` is only "older than TTL_MS (5 minutes)", so a copy stored
  just now is not old, and the edit gate (`utils/old_copy_gate.js` `blocks_old_copy`) lets the edit through.
- CONFIRMED by grep: `app/controllers/api/boards_controller.rb` has no `current_revision` or conflict check, so the second
  save is applied. `utils/old_copy_gate.js:8-10` says the same ("a save sends every attribute, which the server applies").

### (b) Every state the cache entry can be in when a late page arrives, and who put it there

Each removal goes through `_drop` (`:57-61`), which numbers it (`_note_drop`, `:1689-1693`):
1. Dropped by a Basic save, `edit_manager.move_button` or a copy relink: `_invalidate_board` (`:1374-1381`).
2. Dropped by `invalidate` (`:577-584`).
3. Dropped because the revisions check proved it changed (`:1434-1437`).
4. Dropped because the server refused it, a revoked board (`_on_boards_revoked` `:1260-1262`, `_drop_refused_board` via
   `_invalidate_board`). A late page would put back a board the person may no longer view.
5. Evicted for space (`_bound_entries`, `:1355-1366`).
6. Replaced by a newer copy with `force` (Modern's refresh, `controllers/user/board-detail.js:3029`) or by `_fetch_board`.
   `set` keeps it, but the page still pushes its own older copy into the store.
7. Emptied by sign-out (`clear`): handled for the tree pages only, `generation !== _cache_generation` (`:1308`). Corrected
   2026-12-18 (PR #1600 red-team, finding 3): the sign-in and caseload prefetch (`:378-383`) and the two prefetches do not
   recheck it when the answer arrives. Not reachable today: in-app sign-out (`auth_spa_transition`) is not enabled, and
   sign-out reloads the page, which empties this in-memory cache. Left as a follow-up (PR body, draft 2).
8. **Never cached, then saved** (found while writing test 4). A Basic open of a board the cache does not hold fetches it
   with `store.findRecord` and writes no cache entry (CONFIRMED `routes/user/board-alt.js:83-96`). Its save calls
   `invalidate_board`, which finds no entry and so records no drop (`_invalidate_board` `:1374-1381`: `if (entry)
   _drop(entry)`). A tree page carrying that board (a folder tapped before its page arrived) then stores the old copy,
   and no drop check can see it. `invalidate` (`:577-584`) has the same shape. So the fix must also record the names a
   save invalidates when no entry exists.

### (c) Claims about other code

- "Revision-keyed entries are the fix" (learnings 2026-12.md:219): FALSE. `_is_fresh` is true for any entry younger
  than TTL_MS whatever its revision (`:48-50`), and `set` stamps `fetched_at = now`, so the late copy is fresh for 5
  minutes. Only the next revisions check (`:1414-1446`) drops it.
- `_fetch_board` already has both guards (`:1621-1628`): it skips a board dropped since the request started, and pushes
  to the store only when the cache kept its copy. The test is `tests/unit/utils/board-detail-cache-refusals-test.js:143`.
  CONFIRMED. The same review fixed only that path.
- `prefetch_linked` and `prefetch_boards` (`:690-772`) write only to the cache, never the store. CONFIRMED. They can still
  put a pre-save copy into an emptied slot, but each is one board GET (about 30 KB on production), not 1 MB pages in a row.
- To be checked in a test, not assumed: `store.push` of a payload for a record already in the store replaces that
  record's attributes (Ember Data). This is what makes the store push harmful in state 6.

## Proposal

**Candidate A (chosen): give every path that stores a background answer the guards `_fetch_board` has.** Record
`_drop_seq` when the request starts. For each board in the answer: skip it if it was dropped since (`_dropped_since`),
and push it into the store only when the cache kept this copy (`kept.raw === raw`). One shared helper, used by
`_fetch_board`, `_warm_tree_pages` and `_ingest_tree_response`; the two prefetches use its drop check (they push nothing).
A skipped board stays in the warm's member list, so the set counts as not loaded and `_refresh_members` fetches it again.
`invalidate_board` and `invalidate` also record each name they are given as dropped when no entry holds it (state 8).

**Candidate B (rejected): a Basic save writes its saved copy into the cache with `force`, as Modern does.** Then `set`
keeps it and a late page cannot replace it. It covers only state 1 (not revisions, refusals or eviction), and building
a raw payload from Basic's record is new code with its own risks.

**Candidate C (rejected): end every warm on a save by moving `_cache_generation`.** It would also cancel unrelated loads
(the home set) and reset the confirmed revisions (`_clear_warm_state`, `:1282`).

**Risks.** As first written: "the board pages push the cached copy into the store on open, so what a page shows on
open is unchanged". WRONG for Modern (adversarial review of the fix, finding 1, re-checked): Modern takes its fast path
only when the store already has a record with the board's key (`routes/user/board-detail.js:128-133`); the folder
prefetch fills the cache alone, so a board it cached first would never reach the store and its first tap would load it
again. Fixed: when the cache kept a different copy and the store has no record of the board, the cache's copy is pushed;
an existing record is left alone (the pages re-push the cached copy on open, `board-detail.js:141-144`,
`board-alt.js:44-45`).

**Unresolved.** None left from the proposal; the store question above was answered by the review.

**Tests (red first).**
1. Basic save during a tree warm: a root-only entry, a warm started, the board invalidated while page 0 is on the way,
   then page 0 answers with the old copy. Expect: not cached, not pushed. The same for a descendant on page 0.
2. A newer copy kept: a board set with `force` while a page carrying an older copy is on the way. Expect: the cache keeps
   the newer copy and the older one is not pushed.
3. A revoked board dropped while its page was on the way is not put back.
4. The sign-in prefetch (`/tree?root_only=1`): a board dropped while it was on the way is not cached or pushed.
5. The prefetches: a board dropped while its GET was on the way is not cached.
Mutation that must turn them red: remove the drop check from the shared helper (tests 1, 3, 4, 5), and push regardless of
`kept` (test 2).

## Log

- 2026-12-16: fact sheet and proposal written before any code.
- While writing test 4: state 8 (a saved board that was never cached records no drop). Added to the fix.
- `prefetch_all` (`board_detail_cache.js` ~1079) stores answers with a bare `set` too, but nothing in `app/` calls it,
  so it is left as is.
- Verification (Node 22, test builds in the scratchpad, `--test-port 7391`):
  - Fixed code, the test modules of every test file that imports the cache (one `--filter` regex over their module
    names; `tests/utils/persistence-sync-test.js` only names the cache in comments, lines 6658-7628): 420 tests, 420 pass.
  - develop's code with the new tests only: 5 fail on their first intended assertion, the 2 controls pass (red first).
  - Mutants, each built and run alone: no drop check fails tests 1, 3, 4 and 5; pushing regardless of `kept` fails test
    2 only; no name recording fails tests 1, 4 and 5 (the never-cached boards). Controls pass in every mutant.
  - `node scripts/eslint-todo-gate.js`: new=0. The four pinned `ember/no-runloop` rows (lines 175, 268, 328, 936) did
    not move.
- Adversarial review of the fix (one reviewer, committed content only), each finding re-checked in code:
  1. Medium, CONFIRMED: the push gate left Modern folder taps cold (above). Fixed in f779f1c6d. Test 2's zero-push
     expectation encoded the regression, so it now asserts the older copy is never pushed; a new test covers the gap fill
     and a record already in the store.
  2. Low, CONFIRMED: no test for two sign-in passes sharing one `tree:` request, nor for a refusal drop, and the "nothing
     stored" tests passed with a guard that skips everything. Added a joined-request test, a revoked-board test, and a
     board on the same page that is still stored.
  3. Low, PLAUSIBLE, not changed: eviction (`_bound_entries`, past 400 boards) counts as a drop, so a board evicted while
     its page was on the way is skipped and fetched again by `_refresh_members`. Extra requests only, in very large sessions.
  4. Low, not changed (narrow windows, follow-up): `force` stores outside this file are unguarded
     (`controllers/user/board-detail.js:3029`, `:5812`; `utils/old_copy_gate.js:91, :116`). The claim above covers the
     background paths in `board_detail_cache.js` only.
  5. Low, pre-existing, out of scope (follow-up issue draft): `prefetch_linked` and `prefetch_boards` success handlers do
     not check `generation`/`owner`, so an answer after an in-app sign-out can land in the next person's cache.
- Trace to the read for each guard: `_store_answer` is the only place the five background paths call `cache.set` and
  `_push_board_to_store`, and its `_dropped_since` check runs before both. `_dropped_at` is read only by
  `_dropped_since`. `started` is read before the request is sent on every path (per page in `_warm_tree_pages`; on the
  shared `tree:` request object, so a pass that joins it uses the same start).
- 2026-12-18: merged origin/develop (1a4c136e9) into the branch (d4d8384f2); the one conflict was both sides appending to
  `learnings-archive/2026-12.md`, both entries kept. After the merge: `npm run lint:js:ci` new=0, and
  `ember test --filter "/board.detail.cache|board_detail_cache|boarddetailcache/i"` 110 tests, 110 pass, 0 skip.
- 2026-12-18, red-team review of PR #1600 (head b0ea817c4; verdict ship, three Low findings; posted to the PR). Each
  finding re-checked in code:
  1. CONFIRMED: an eviction counts as a drop (`_bound_entries` → `_drop` → `_note_drop`), so at 400 boards a page that
     stores a new board can push out an expired board later on the same page and then skip that board's copy. This PR
     made it reach the tree pages (before, only `_fetch_board` had the check). Cost: refetches, no lost edit. The
     reviewer's counter-measure (never count an eviction) was rejected: a fresh newer copy stored after a page was asked
     for could be pushed out, and the page's older copy would then be stored and pushed, the bug this PR fixes. Chosen:
     an EXPIRED entry is removed without counting as a drop; a fresh one still counts. ASSUMED, not load-bearing for
     edits: no request stays on the way longer than TTL_MS (5 minutes; a 1 MB page on 2G is about 3).
  2. CONFIRMED: no test checked that `prefetch_linked` still caches an answer nothing dropped. Added one.
  3. CONFIRMED and not reachable today: state 7 above, corrected. Follow-up only.

- 2026-12-18, verification of the finding 1 and 2 changes. Done: the fix with the 3 new tests, every board-cache module
  (`--filter "/board.detail.cache|board_detail_cache|boarddetailcache/i"`): 113 tests, 113 pass, 0 skip. NOT done
  (stopped under Rule 0.13 after own errors): (a) the red-first and mutant runs used `--filter "/late.answers/i"`, which
  matches no module name ("answers that land after a save"), so they ran nothing; (b) the lint gate reports new=2,
  `qunit/no-assert-logical-expression` at late-answers-test.js:289 and :325 (`&&` in an assertion). Remaining, in order:
  fix the two assertions with a local variable; rebuild the three variants (scratchpad bdc-pre-evict.js,
  bdc-evict-mut.js, bdc-evict-fix.js) and run them with `--filter "answers that land after a save"`. Expected: pre-evict
  fails only the expired-board test; evict-mut (no eviction counted, and prefetch_linked never stores) fails the
  newer-copy and folder prefetch tests; the fix passes all 13. Then lint new=0, push, update the PR body.
- 2026-12-18, remaining steps done. The two `&&` assertions now read a local variable (same check: the presence
  assertion before it is unchanged). Lint gate new=0. Each variant built and run alone with
  `--filter "answers that land after a save"` (13 tests each, checked by the script):
  - pushed head b0ea817c4 with the new tests (red first): only the expired-board test fails, on "the expired board
    pushed out for space is stored again from the page".
  - mutant (no eviction counted, and prefetch_linked never stores): only the newer-copy test ("the older copy of the
    board pushed out is not stored") and the folder prefetch test ("cached") fail.
  - the fix: 13 of 13 pass. Every board-cache module: 113 tests, 113 pass, 0 skip.
