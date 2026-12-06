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
