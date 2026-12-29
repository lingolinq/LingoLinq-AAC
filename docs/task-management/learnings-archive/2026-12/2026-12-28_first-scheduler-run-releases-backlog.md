# The first run of a scheduler that never ran releases everything stored up for it

**Keywords:** scheduler:dispatch, RemoteAction, push_remote_logs, Resque queue, staging, first run

- Before turning on `scheduler:dispatch` where it hasn't been running, count due `RemoteAction` rows
  (`act_at` in the past) as well as the rows the daily tasks would delete. `push_remote_logs` is an
  hourly task, so even a run outside 06:00 UTC drains them into Resque. On staging that was about
  61,000 rows, and dev shares the queue.
- Those rows are not only stats. `app/models/remote_action.rb` also handles stored-file deletes and
  emails.

Source: `docs/task-management/2026-12-28_staging-scheduler-daily-trigger.md`.
