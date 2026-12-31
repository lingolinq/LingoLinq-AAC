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
| `swap_images`, `translate_set`, `update_privacy`, `finalize_imported_boards` and `Board.import` load a set of boards, then save each one later from the old copy | CONFIRMED by red specs |
| `updated_at` tells which copy is newer | FALSE: Rails sets it when a save starts, so an edit that waited for the row lock is stored with an older time. Found by the load test, CONFIRMED by red specs |

How often: the sound job needs only one person and one worker, because it runs for seconds after a
new board is made and the person may be editing it. So do the jobs that walk a set, most of all
`swap_images`, which looks pictures up over the network before it saves. The others need an edit within milliseconds.

## The fix

- **Methods that read, change and save one key** (`schedule_track`, `track_downstream_with_visited`,
  `touch_upstream_revisions`) run in `with_lock`.
- **Methods that work first, then save their copy** use the new `Board#save_current_record!`: lock the
  row, check the copy is current, save. If it is not, they queue themselves again; `refresh_stats`
  skips the board, as it already does for one edited before it got there.
- **The sound job** makes its sounds first, then adds each, under the lock, to a current button that
  still has the same text and no sound.
- **Jobs that walk a board set** (`swap_images`, `translate_set`, `update_privacy`) and the two imports
  use the new `Board#with_current_copy`: lock the row, re-read the board if it was saved since it was
  loaded, skip it if it was deleted, then change and save it. Slow work stays outside the lock.
  - `swap_images` looks its pictures up first, then replaces only pictures that are still there.
  - `translate_set` applies fallbacks (which replace or delete words) only to buttons whose words have
    not changed since the board was loaded. It also skips a board it already did: re-reading a board
    linked from two places would otherwise translate its translated words again (bread, pain, douleur).
- "Saved since" means any difference in `updated_at`, not only a newer time.

Rejected: a Board copy of `User.update_settings_locked` (needs copy-back rules and would lose the
`generate_stats` values); adding only the old check to `current_library` (the gap stays); writing one
key in SQL (the column is encrypted).

## Checks

- `spec/models/concerns/board_stale_save_spec.rb`: 25 examples. A second connection holds the row lock
  and commits an edit while each job runs, or the edit lands between the job's steps. Each part of the
  fix was removed in turn to check that an example fails.
- Four workers running swaps, translations and privacy changes on 12 linked boards while a script edits
  them, picture lookups stubbed: the code before this part lost 53 of 348 edits; now 0 of 1,041.
- Six workers, 309 imports on the final code: 0 wiped, 0 failed. Before the fix, 288 imports made 159
  saves from an old copy.

## Still open

Whole-board saves this change does not cover, so it alone does not make a second worker safe:

- `rename_deep_links` (`app/models/concerns/renaming.rb`), `slice_locales` (`relinking.rb`),
  `BoardSetCopier` relinking, `restore_urls` and `cascade_level_to_downstream_boards` (`board.rb`),
  the `author_ids` cache (`sharing.rb`), `link_clones` and `generate_from` (`board_content.rb`; a copy
  re-saves the original board).
- Two swaps to different libraries running at the same time (needs two workers) can leave the first
  library's pictures with the second library's marker.
- If someone makes a linked board private while a "make public" job runs, the job still makes it public.
