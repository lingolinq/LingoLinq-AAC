**A job that saves a Board writes its old buttons too; lock before the check, not after.**
`settings` is one encrypted column, so saving any key saves them all. Comparing `updated_at` and then
saving still loses an edit that commits in between. If the job works first and then saves its copy, use
`save_current_record!` and requeue on `StaleObjectError`. If it only changes one key, use `with_lock`, which
reloads the board and silently drops unsaved in-place `settings` changes. Prove it with a second
connection that holds the row lock; an edit on the same connection cannot overlap.
A job that changes several keys on a board it loaded earlier uses `with_current_copy`. `updated_at` is set
when a save starts, so compare it with `!=` at microseconds (`floor(6)`, what the
database keeps), never `<`: an edit that waited for the lock has an older time.
Re-reading can also change a job's meaning. A board linked from two places was translated twice, and the
second pass translated the translated words. Check what happens when the job reaches a board again.
Citation: `spec/models/concerns/board_stale_save_spec.rb`.
