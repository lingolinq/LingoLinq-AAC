# Board jobs can save an old copy over newer buttons

Date: 2026-12-30. Branch: `traci/fix/board-job-stale-save`. Author-Model: Claude Opus 5.6.

## Goal

A background job that changes one small board setting must never put back older buttons.

## Diagnosis (develop b307ff582)

`Board.settings` is one encrypted column, so a save that changes any key writes every key, buttons
included. Some jobs load the board, work, then save. An edit or import that commits in between is
overwritten: an import can end with no buttons, and a person's edit can be undone.

| Fact | Label |
|---|---|
| `Board#current_library(true)` saves with no check that its copy is current (`app/models/board.rb:3046`) | CONFIRMED by forcing the overlap |
| `schedule_track`, `track_downstream_with_visited` and `touch_upstream_revisions` do the same (`app/models/concerns/upstream_downstream.rb:382`, `:395`, `:274`) | CONFIRMED by the red specs |
| `update_setting` checks `updated_at`, then saves, with nothing holding the row between (`app/models/concerns/processable.rb:78-83`) | CONFIRMED by the red spec |
| Every other Board caller of `update_setting` passes through that one check | CONFIRMED by grep |
| `track_downstream_boards` puts `generate_stats` values on its copy before `update_setting` (`upstream_downstream.rb:197`), so `update_setting` must save that copy, not a re-read one | CONFIRMED |
| A stale `update_setting` answers `'pending'` and retries in a job; `spec/models/concerns/sharing_spec.rb:997` relies on it | CONFIRMED |
| No caller of the locked methods holds unsaved changes on the board (`with_lock` would drop them) | CONFIRMED by reading each caller |
| `with_lock` works on a Board | FALSE today: `Board#reload` takes no arguments (`board.rb:2693`), and Rails calls `reload(lock: true)` |
| No code saves a Board with `touch: false`, which `updated_at` could not reveal | CONFIRMED by grep |

How often: 288 random imports with 6 workers wiped none, though 159 stale saves happened; earlier runs
wiped 2 to 4 of about 50. With one worker, 66 rounds of editing lost nothing. Production and staging
run one worker each (2026-12-30), so this is rare today. It has to be fixed before a second is added.

## Choices

- **A. Lock, then act on current data (chosen).** The four methods run their read, change and save in
  `with_lock`. `update_setting` on a Board locks the row before its check and keeps the lock through
  the save. Keeps every existing contract.
- **B. A Board copy of `User.update_settings_locked`.** Works, but it needs copy-back rules, and
  `update_setting` would lose the `generate_stats` values. More code for the same result.
- **C. Only add the existing check to `current_library`.** Rejected: the gap between check and save remains.
- **D. Write one key in SQL.** Not possible: the column is encrypted.

## Risks

- The row lock now starts before the save's callbacks rather than at the UPDATE, so a second writer to
  the same board can wait a little longer. Each method locks one board at a time.
- `current_library` looks up the board's pictures while holding the lock.
- An editor who loaded the board earlier and saves later still overwrites a job's small setting. That
  is the opposite direction, loses no buttons, and the jobs recompute those values.

## Test, and the mutations that must fail it

A second connection holds the row lock, commits an edit, and each job method runs meanwhile on a copy
loaded before it. The edit and the job's own setting must both be stored. Removing any one lock must
turn that method's spec red.
