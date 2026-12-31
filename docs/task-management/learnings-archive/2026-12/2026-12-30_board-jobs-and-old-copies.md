**A job that saves a Board writes its old buttons too; lock before the check, not after.**
`settings` is one encrypted column, so saving any key saves them all. Comparing `updated_at` and then
saving still loses an edit that commits in between. If the job works first and then saves its copy, use
`save_current_record!` and requeue on `StaleObjectError`. If it only changes one key, use `with_lock`, which
reloads the board and silently drops unsaved in-place `settings` changes. Prove it with a second
connection that holds the row lock; an edit on the same connection cannot overlap.
Citation: `spec/models/concerns/board_stale_save_spec.rb`.
