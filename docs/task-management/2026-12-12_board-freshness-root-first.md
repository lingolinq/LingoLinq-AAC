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
