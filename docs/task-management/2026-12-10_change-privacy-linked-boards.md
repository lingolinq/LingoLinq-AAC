# Change Privacy: linked boards when the button set fails (PR #1501)

## Facts

- READ: the ids sent come from `BoardHierarchy#selected_board_ids` (`app/frontend/app/utils/board_hierarchy.js`),
  read in `update` in `app/frontend/app/components/board-privacy.js`. The server adds the root and stops at any board
  not in the list (`Board#update_privacy`, `app/models/board.rb:2893`). CONFIRMED.
- SHAPES of `hierarchy`: null, loading, error, a tree from the button set, a tree from the live links. CONFIRMED.
- A live-links tree could leave boards out without being marked incomplete: boards behind a disabled link were
  skipped, and a board known from a list has no `buttons` (`lib/json_api/board.rb`, `list_summary`), which
  `findRecord` returns from the store as it is. The server's privacy change reaches disabled links
  (`get_immediately_downstream_board_ids`). CONFIRMED.
- `load_boards` rebuilds the tree with default ticks when a missing board triggers a button-set reload, so a board
  the person unticked came back ticked. Already on develop; the fallback added a second way in. CONFIRMED.
- `LingoLinq.Buttonset.load_button_set`'s inner `generate` has no overall limit, so the load may never settle.
  This PR disables Update while loading, so that locked the dialog. CONFIRMED.

## Choices

- `boards_missing` as the error test: rejected. Very large sets carry a `_trunc` id
  (`app/models/concerns/upstream_downstream.rb:125`), so they would never get the fallback, and the picker already
  shows a "may be missing" note. The boards are found at the source instead.
- Reusing `copy_hierarchy_loader.js`: rejected. It drops the options that lock other people's boards.
- Limits: 60 seconds for the button set (what its own load allows), then 60 for the live links, then Retry. A failed
  button set goes to the live links at once. 20 seconds was rejected: the live links are the stricter source, so a
  slow but good button set would have been dropped for an error.

## Tests

`tests/unit/utils/board-hierarchy-picker-test.js`, `tests/unit/components/board-privacy-hierarchy-test.js`.
