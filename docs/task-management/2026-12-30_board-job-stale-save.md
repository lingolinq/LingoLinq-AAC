# Board jobs can save an old copy over newer buttons

Date: 2026-12-30. Branch: `traci/fix/board-job-stale-save`. Author-Model: Claude Opus 5.6.

## Goal

The background jobs listed below must not put back older buttons when an edit lands while they run.
Other jobs that save a whole board still can; they are listed at the end.

## Diagnosis (develop b307ff582)

`Board.settings` is one encrypted column, so a save that changes any key writes every key, buttons
included. Some jobs load the board, work, then save. An edit or import that commits in between is
overwritten: an import can end with no buttons, and a person's edit can be undone.

Line numbers are develop's, before the change.

| Fact | Label |
|---|---|
| `current_library(true)` saves with no check that its copy is current (`app/models/board.rb:3046`) | CONFIRMED by a red spec |
| `schedule_track`, `track_downstream_with_visited`, `touch_upstream_revisions` do the same (`app/models/concerns/upstream_downstream.rb:382`, `:395`, `:274`) | CONFIRMED by red specs |
| `generate_stats(true)` (`board.rb:444`) and `refresh_stats` (`:357-364`) do the same | CONFIRMED by red specs |
| `update_setting` (`app/models/concerns/processable.rb:78-83`) and `check_for_parts_of_speech_and_inflections` (`board.rb:2292`) check, then save, with nothing holding the row between | CONFIRMED by red specs |
| `process_suggested_sounds_async` (`board.rb:1666-1701`) makes one speech call per button, then saves the copy it loaded first | CONFIRMED by a red spec |
| `track_downstream_boards` puts `generate_stats` values on its copy before `update_setting`, so `update_setting` must save that copy, not a re-read one | CONFIRMED |
| A stale `update_setting` answers `'pending'` and retries in a job; `spec/models/concerns/sharing_spec.rb:997` relies on it | CONFIRMED |
| `with_lock` works on a Board | FALSE before this change: `Board#reload` took no arguments (`board.rb:2693`), and Rails calls `reload(lock: true)` |
| `current_library(true)` is never called with unsaved buttons | FALSE: `spec/models/board_spec.rb:6288` does, so it can't use `with_lock`, which reloads |

How often: the sound job needs only one person and one worker, because it runs for seconds after a
new board is made and the person may be editing it. The others need an edit within milliseconds.

## The fix

- **Methods that read, change and save one key** (`schedule_track`, `track_downstream_with_visited`,
  `touch_upstream_revisions`) run in `with_lock`.
- **Methods that work first, then save their copy** use the new `Board#save_current_record!`: lock the
  row, check the copy is current, save. If it is not, they queue themselves again; `refresh_stats`
  skips the board, as it already does for one edited before it got there.
- **The sound job** makes its sounds first, then adds each, under the lock, to a current button that
  still has the same text and no sound.

Rejected: a Board copy of `User.update_settings_locked` (needs copy-back rules and would lose the
`generate_stats` values); adding only the old check to `current_library` (the gap stays); writing one
key in SQL (the column is encrypted).

## Checks

- `spec/models/concerns/board_stale_save_spec.rb`: a second connection holds the row lock and commits
  an edit while each job runs; one sound example edits between speech calls instead. All 11 fail on
  develop's code (the last because its method is new) and pass here. Thirteen mutations, each
  removing one part of the fix, are all caught.
- The first version of that spec left `board_locales` rows behind and broke two controller specs run
  after it. It now leaves every table's row count unchanged.
- Six workers, 539 imports: 0 wiped, 0 failed, 0 saves from an old copy. Before the fix, 288 imports
  made 159 such saves.

## Still open (same defect, bigger jobs; not in this change)

`swap_images`, `translate_set` and `update_privacy` load linked boards, then save each one later.
`finalize_imported_boards` (`lib/converters/api_json_bundle.rb`) saves the import's own copies again.
An edit to a linked board while one of these runs can still be undone, so this change alone does not
make a second worker safe.
