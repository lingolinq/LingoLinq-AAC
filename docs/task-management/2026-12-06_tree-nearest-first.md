# /tree answers nearest folders first

Started 2026-12-06. Branch `traci/perf/tree-nearest-first` from `origin/develop`. PR 2 of the shared board download
queue work (`docs/task-management/2026-12-06_shared-board-download-queue.md` on `traci/feat/shared-board-download-queue`).

## The ask

When a board set loads, the folders right under the top board should arrive first, so the first taps open at once
(Traci's queue requirement 4, "nearest folders first"). Server only; no client change.

## Facts (CONFIRMED unless marked)

- Where the order is READ: `Api::BoardsController#tree` takes `root.settings['downstream_board_ids']` as stored, then
  `.first(MAX_TREE)` and pages it by `offset` (`app/controllers/api/boards_controller.rb`, `ids = ...` in `tree`).
- Why it is not nearest-first: `track_downstream_boards!` groups the closer descendants first, then
  `downs.uniq.sort` sorts the list as strings (`app/models/concerns/upstream_downstream.rb:111-129`).
  `immediately_downstream_board_ids` is sorted the same way (`:429`), so neither stored list knows button order.
- The stored sorted form is compared (`downstream_ids_changed`, `upstream_downstream.rb:130`), so the stored list is
  left alone; only the `/tree` answer's order changes.
- Reading order: `grid['order']` is rows of button ids (`board.rb` `grid_buttons` reads it via
  `BoardContent.load_content(self, 'grid')`); `grid_buttons` itself returns buttons in stored order, not grid order.
- Paging: pages walk the capped list by offset; the order must be the same on every page request for one root. The
  new order is a pure function of the root's buttons, grid and stored list, so it is (an edit between page
  requests can reorder it, as an edit can change the stored list today).
- Older app builds (no `offset`) get every board in one answer; order changes nothing for them.
- Cap: with more than MAX_TREE (500) descendants, the root's own folders are now always inside the cap.

## Shapes

- No grid or no buttons: direct list empty; answer order = stored order (existing specs unchanged).
- A button opening a board not in the stored list (or the root itself): ignored, so the answer never gains a board.
- Two buttons opening the same board: listed once, at its first position.
- The `_trunc` placeholder id: stays in the rest, in stored order.

## Log

- 2026-12-06: facts above; red spec next.
- 2026-12-06: red first: 3 new `#tree` examples failed on the stored order (expected nearest-first, got stored).
  Fix: `UpstreamDownstream#downstream_board_ids_nearest_first` + one line in `Api::BoardsController#tree`.
  Green: all 27 `#tree` examples; `boards_controller_spec.rb` + `upstream_downstream_spec.rb` 271 examples, 0
  failures, 2 pending (both pre-existing empty `it` placeholders, lines 2604 and 412).
  Falsified: dropping the stored-list filter, dropping `.uniq`, and using stored button order instead of the grid
  each turned one of the new examples red. The "opened twice" example walks one board per page, since a single
  page already dedupes within itself and could not catch a missing `.uniq`.
- 2026-12-06: lessons added to learnings-archive/2026-12.md: text-sorted board lists vs grid order (this PR), and #1370's missing entry (Traci chose to ship it in the next sync PR).
- 2026-12-06: pushed; PR #1493 opened against develop.
- 2026-12-07: Codex review of #1493 (P2), verified at `app/models/board.rb:1791-1810`: on a shallow clone (`user/my:...`
  or a suffixed id) `Board#buttons` adds the viewer's suffix to every `load_board.id`, while `downstream_board_ids`
  keeps the plain ids, so the exact-match filter dropped every direct folder and those roots kept the old order (no
  breakage, no benefit; home boards are often shallow clones). Red first: new example "shallow clone (suffixed id)"
  failed on the old order. Fix: match by the id before any '-' and send the STORED form, so the answer still holds only
  stored-list boards. Green: 28 `#tree` examples; boards controller + upstream specs all pass (2 pre-existing pending).
  Falsified: exact-id matching (no base) fails the shallow example; no filter fails two; no uniq fails one.
