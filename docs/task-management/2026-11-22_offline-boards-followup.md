# Offline boards follow-up: the non-blocking findings of #1328's final review (2026-11-22)

Branch `traci/fix/offline-boards-followup`, from develop at 4494d67ac (#1328 squash-merged). Source list:
`~/offline-sync-handoff/NEXT-after-1328-followup.md` (items 1-7). Record of #1328:
`docs/task-management/2026-11-16_offline-boards-page.md`, "Final review result (2026-11-21)".

LEARNINGS consulted: "Observers are not an event bus, and they fire synchronously here" (items 6, 7);
".eslint-todo is line-anchored" and "Tell an .eslint-todo line shift from a real finding" (services/persistence.js
edits stay on existing lines).

Rules carried over: no existing test's fixture, assertion or title changes without Traci's OK; line-anchored lint
baseline; i18n; ask before push/PR/GitHub comment; list every writer before relying on a value; test rows in the shape
the real sync writes; one unit at a time, red test first, mutants after.

## Items
1. Medium: liked boards drop off after 5 syncs that did not finish (the 5-entry device log). Design needed.
2. Low: revision-confirmed 'cached' rows are not counted as answers (a board shared again stays hidden).
3. Low: Basic says "No boards are saved" before it knows the user name.
4. Low, tests: the merged picture-failure row (mutant N4); the `walked_whole` `!e.confirmed` guard (mutant N10).
5. Low, behind `auth_spa_transition`: back online, a list read from another account's database can stay up.
6. P2 (Codex, unverified): Basic's read does not re-run when device trust or the restored sync log arrive.
7. P2 (Codex, unverified): Basic's result guard checks only the user name; an older spell's read can overwrite a newer.

## Item 2: revision-confirmed 'cached' rows count as answers
Fact sheet:
- (a) Read: `seen_by_last_sync` treats a positive row as a real answer only when its board is in the entry's
  `answered` list (utils/offline_board_list.js); the list is filled by `note_answered` (utils/sync_board_fallback.js).
  CONFIRMED.
- (b) The three 'cached' writers in board_lookup: :2771 `safely_cached_boards[id]` is set when a board's linked images
  and sounds were found locally and its revision does not CONTRADICT the server list (:3316-3318), which includes a
  board the list does not mention, so it is NOT proof of a server answer (the handoff called it one: wrong); :2774 the
  server's revision list has this board at its current revision (board_revisions gives a revision only to boards the
  person can view, users_controller.rb:803; fetched live, utils/board_revocation.js fetch_revisions): a real answer;
  :2777 `allow_any_cached`: no answer. CONFIRMED.
- (c) A liked seed's lookup id is its key; fresh revisions are keyed by id AND key (users_controller.rb:806-807), so
  :2774 is reachable for a liked seed. CONFIRMED.
Fix: `note_answered` on :2774 only, on the existing line. Red test first ("counts a revision-confirmed cached board as
answered, and an allow_any_cached one not", in the #1212 describe): failed before, 10/10 after.

## Items 3, 6, 7: verified NOT real (adversary, read-only, 4494d67ac); no change
- Item 6 (Codex P2): every cold-start writer sets `appState.sessionUser` before `currentUser` from the same record
  (services/app-state.js find_user, set_current_user, refresh_session_user), so `load_device_boards`, which waits for
  `currentUser.user_name` (components/dashboard/classic-view.js:695-697), never sees trust unknown; the sync log is
  restored by `persistence.setup` (created by the session initializer before routing, services/session.js:514;
  persistence.js:249-256), and its one settings read is queued before the index route's user lookup, which the
  dashboard waits for (routes/index.js:57-68); IndexedDB and the SQLite bridge serve in order. Naive fixes rejected:
  observing `sync_log` does nothing (the spell cache returns early); observing `sessionUser` only adds runs.
- Item 7 (Codex P2): two reads can overlap (no debounce on online flips; `find_all` can take seconds), but neither
  backend completes them out of order (IndexedDB transactions per database in creation order; SQLite native calls
  FIFO). A per-read token, like Modern's `list_id`, would be optional hardening; a spell-equality guard would be
  wrong (it drops a first read that lands after reconnect and leaves "Finding..." stuck).
- Item 3 (senior pass, from the diff): Basic calls `load_device_boards` synchronously in `didInsertElement`
  (classic-view.js:138), which sets `{loading: true}` before the view can show; `showOffline` turns on only after a
  separate async read (authenticated-view.js:439-445), and `user_name` is known before the dashboard renders (above).
  The null-boards empty state is not reachable on the default path. (With `auth_spa_transition`, off, untested.)

## Item 5: back online, a list from a database that is no longer the signed-in person's ends
Fact sheet: (a) read: `end_device_view_online` (controllers/user/index.js) kept a list whose `user_name` matched the
page's person; (b) shapes: after an SPA sign-out and sign-in (auth_spa_transition, off) the open database stays the
earlier person's, so `device_db_user()` (utils/offline_board_list.js current_device_db_user) returns null, while a
list read from it still carries the page person's name; (c) `show_device_boards` computes `me` (the database owner)
before the read. CONFIRMED. Fix: stamp `records.db_user = me`; `own_list` also needs `list.db_user ===
this.device_db_user()`. Red test first (failed), 25/25 after. No baselined rows below :1940 in this file.

## Item 4: tests for the merged picture-failure row and the stop guard
Two assertions groups in a new test (real row shapes): a first sync that reached the board with one picture missing,
merged into its row (`{status, error, content}`), lists it with and without `answered`; a stop with a failed write
(`errored`, `storage_failed`, `confirmed`) never lists. Guards, so their worth is the mutants (I4a, I4b).
Mutants (items 2, 4, 5), all KILLED: I2 no note on the revision-confirmed cached row; I4a a content error not
positive (the old N4); I4b the `!e.confirmed` guard dropped (the old N10); I5 the database owner not checked.

## Item 1: liked boards drop off after 5 syncs that did not finish (proposal, for adversarial review)
### Fact sheet
- (a) Read: `seen_by_last_sync(sync_log, user_name)` (utils/offline_board_list.js) reads only `persistence.sync_log`,
  filtered by `user_id`; callers: controllers/user/index.js `show_device_boards`, components/dashboard/classic-view.js
  `load_device_boards`. CONFIRMED.
- (b) The log keeps the newest SYNC_LOG_KEEP = 5 entries for every sync on the device (utils/sync_log_store.js:16):
  `record_sync_log` (`log.slice(-5)`, :61) is the single path every writer passes its new list through
  (services/persistence.js finished :2431, stopped :2473, cancel :5129); `merge_logs` (:82-101, restore) also keeps the
  newest 5. So an entry leaves the log only in those two places. Entries that evict a deciding one without deciding
  anything themselves: stops, cancels, other people's (supervisee) syncs, early failures with empty statuses.
  CONFIRMED.
- (c) Saved and restored as one `settings` record `syncLog` `{owner, entries}`, only for the signed-in owner of the
  open database (`log_owner`); sign-out clears the memory copy (services/app-state.js clear_user_state). CONFIRMED.

### Proposal
- **A (chosen): fold each entry into a per-person verdict map as it leaves the log.** A new
  `utils/board_verdicts.js` holds the one rule, shared by the reader and the fold:
  `entry_verdicts(entry)` (per token: `false` when a row of the entry is `refused`; else `true` for a positive row of a
  whole sync whose `answered` names the board and that is not 'kept'; else `'weak'` for a positive row of a whole
  sync), and `fold(state, entry)` (a decisive value replaces; `'weak'` only fills an empty token). `record_sync_log` and
  `merge_logs` fold the entries they drop into `persistence.board_verdicts[user_id]`, saved in the same `syncLog`
  record (`verdicts`), restored with it, cleared with it on sign-out. The reader starts from the stored verdicts for
  the person and folds the person's log entries oldest to newest, then decides as today (any token `false`: hidden;
  any `true` or `'weak'`: listed). Same semantics as reading an unbounded log; the 5-entry display log is unchanged.
- **B (rejected): keep each person's newest finished entry beyond the limit.** It does not keep refusals: [whole
  answered, stop that refused, 5 more stops] would drop the refusal and keep the answer, listing a refused board.
- **C (rejected): raise SYNC_LOG_KEEP.** Only delays it, and Sync Details reads the same list.
- Risks: the map grows with every board a person's syncs reached (tokens are id and key; about one entry's size);
  a token for a board no longer liked stays (harmless: only liked seeds of other owners are checked). Unresolved:
  whether to cap the map; whether `merge_logs` can drop an entry that was never in memory (restore of an over-long
  stored list) and needs folding too.
- Tests (red first): [whole answered, 5 stops] listed; [whole answered, stop refused, 5 stops] hidden; [refused,
  5 supervisee entries] hidden; the map survives a save and restore and is cleared on sign-out; reader parity on the
  existing tests. Mutations: no fold on eviction; fold ignoring refusals; weak overriding a decisive value; map not
  saved; map not cleared on sign-out.

### Review of the item 1 proposal (adversary, 2026-11-22): proceed with changes; split out (Traci)
The fold rule matches the full, untrimmed log (0 mismatches in 200,000 random sequences against the real reader).
Conditions before building: decide per BOARD by the newest verdict across its tokens (a refusal under the global id
plus later key-only answers would otherwise hide the board forever; today it returns once the entry leaves the log);
fold on write (in `record_sync_log`), not on eviction; never save `verdicts` until restore has merged for this owner,
and reset the restore flag on sign-out; a null-prototype map (user names like `__proto__` are valid); fold only other
owners' tokens; tests for save-then-restore, stored plus memory over 5, this session's verdicts surviving restore,
row order within an entry, both callers passing the map, and a harness reset. Estimate 3-4 h.
Traci (2026-11-22): open this PR now with items 2, 4 and 5; build item 1 in its own PR with the reviewed design.

## Review of the follow-up (2026-11-22/23)
- Senior pass (diff only): approve with comments; M1 (same-session case), M2 (empty db_user), M3 (revisions
  provenance), L3 (answered shape) checked NOT real (existing test "the same person's list stays..." pins the stamp;
  `show_device_boards` returns before reading when `me` is empty; fetch_revisions is a live request; the entry stores
  `answered` as an array).
- Red team: ship with conditions. CONFIRMED and fixed (91bb2ed14, 1422c8219): item 2 covered only boards already in
  memory; sync_boards' batch pre-step 'cached' rows and batch-download rows are server answers too (the fact sheet's
  "three cached writers" missed the pre-step; it is reachable on the first sync after launch and every Basic sync).
  The revision-match answers now count only from a view-checked (wrapped) revisions list
  (board_revocation.js checked_revisions / view_checked): an older server's flat map lists every tree board. Item 4's
  answered assertion now has an older refusal before it. Mutants J1-J6 all KILLED.
- Red team, short check of that delta: ship with conditions; two Lows, judged not needing a fix (Traci: fix only if
  real problems): (1) no whole-sync test pins the view-checked gate on the pre-step and batch paths: the gate only
  matters when the app talks to an older server (flat revisions), which the web app never does; the check itself is
  pinned at board_lookup and in the revocation unit test. (2) a late batch answer could note into the next account's
  sync_progress after a sign-out and a new sign-in mid-sync: not reachable while `auth_spa_transition` is off (signing
  in as someone else reloads the app); the same class exists at the older note sites. Note for the flag rollout and
  the item 1 PR (it touches the same sync_progress handling).
Checks at 1422c8219: 782 tests on the sync, offline and revocation filters, 773 pass, 9 skipped (pre-existing), 0 fail;
lint gate adds nothing (baseline untouched); gitleaks clean.

## Codex review of #1365 (1422c8219): one P2, NOT real; no change
Claim: a board fresh in memory and looked up by id takes board_lookup's 'downloaded' branch (services/persistence.js
~:2785) and records no answer, so a refused liked board shared again could stay hidden. Not reachable for the rows the
rule reads: the offline list applies the refusal rule only to other owners' LIKED seeds (utils/offline_board_list.js
:137); a liked seed carries only its key (utils/offline_sync_seeds.js:59), so its lookup id contains '/',
`key_for_id` is set (persistence.js:2754) and the fresh branch (`!fresh || key_for_id || partial_load` false) is never
taken. A fix was written red-first, then removed on Traci's instruction to fix only real issues.

## Closing the review gaps (2026-11-23)
- `/review-pr` on 32b806904..1422c8219 (the two commits after the dual review): approve with comments, no Critical
  or High. M1 = the red team's gate-test Low (judged not needed); M2 test-helper duplication (tidy-up); L1 already
  falsified (J1 killed only by the pre-step test, J6 only by the batch test); L2 covered by #1328's "refused, then a
  reload served from the device copy" assertion; L3 the comment's note_answered reference is correct
  (utils/sync_board_fallback.js); L4 settled by green CI.
- PR description: the /pr-preflight P2 entry-point table added (where the changed rules are read; uncovered: Basic has
  no back-online exit, so the db_user check applies to Modern's boards page only).

## Closing (2026-12-06)
Merged as #1365 (items 2, 4, 5); item 1 shipped in #1390 (`2026-11-23_offline-liked-board-verdicts.md`). This log
was kept under the gitignored dash name until now, so it reached develop in the docs PR that also added the lessons
(`learnings-archive/2026-12.md`, "Offline device lists: count writers, and the open database is chosen at boot") and
the `auth_spa_transition` rollout note (`docs/AUTH_SPA_TRANSITION_PLAN.md`, risks R11 and R12).
