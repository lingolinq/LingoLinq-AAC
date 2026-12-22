# A new user's starter copy locks that user's row for minutes

Date: 2026-12-12. Found by the staging check pass after the 2026-12-11 promotion (#1536).

## Symptom

On staging, any write to a brand-new account while its starter board set was being copied waited 15 s and failed with
a 500 (`Rack::Timeout`, ~14.97 s in ActiveRecord): a password change 20 s after sign-up (`users#update`), a board create,
and even a plain `GET /api/v1/users/<id>`, because `User#registration_code` (`app/models/user.rb:403-409`) saves the
user when the setting is missing. One test browser retrying from the device sign-in page every 500 ms then filled both
web workers' threads (staging outage 2026-12-12 03:01-03:10 UTC). Cloud SQL logs: 238 cancelled
`UPDATE "users" SET settings, updated_at` statements on one row version between 03:02:08 and 03:10:36, every wait inside
that same user's own starter job.

## Fact sheet

(a) Where the row is written while the lock is held.
- CONFIRMED `app/models/concerns/sharing.rb:65-71`: `expire_deep_shared_lists!` runs
  `User.where(id: local_ids).update_all(boards_updated_at: Time.now)` for the board's author (`:68`) and include-downstream
  sharees. In Postgres an UPDATE takes a row lock until the transaction ends. The comment at `:62-64` ("no row lock") is
  wrong.
- CONFIRMED `app/models/concerns/upstream_downstream.rb:214-221`: `save_tracked_downstream` calls it right after
  `save_without_post_processing` when `downstream_board_ids` changed. It is the only caller (`git grep`).
- CONFIRMED: no other users-table write in `upstream_downstream.rb`, `board_downstream_button_set.rb`, `relinking.rb` or
  `board_caching.rb`; the other one in `sharing.rb` (`:145`) is the share flow.

(b) Which transaction holds it, and for how long.
- CONFIRMED `app/models/user.rb:4233-4241`: the starter job's last step, `like_library_copy!`, calls `copy.star!`;
  `app/models/board.rb:211-214`: `star!` saves the board.
- CONFIRMED `app/models/board.rb:68`: `after_save :post_process`, so it runs inside that save's transaction.
- CONFIRMED `board.rb` `post_process`: when the board has no button set yet and the save is not a copy or bulk copy
  (a star save: `content_changed` false, so `is_new_board` false), it calls `BoardDownstreamButtonSet.update_for`
  INLINE. During a bulk copy the button sets were deferred to the slow queue, so the root copy has none yet.
- CONFIRMED (worker logs): that inline run touches all 94 boards ("touching downstreams", "saving because downstream
  boards changed", "done tracking!" x94), about 6 s each, ~9 minutes in all.
- So the first `expire_deep_shared_lists!` locks the new user's row and the lock lasts until the star save commits.
  ASSUMED (strong, not proven by `pg_locks`): this is the lock the cancelled UPDATEs waited on. Evidence: same row,
  every wait inside that user's own job, and the only users-table write in the cascade.

(c) Cross-file claims the fix relies on.
- CONFIRMED: `ActiveRecord.after_all_transactions_commit` is the repo's primitive for "after the outer transaction
  commits" (`board_caching.rb:193`, `processable.rb:93`, `supervising.rb:323`, `organization.rb:1703`, others). Rails
  7.2.3.2 (`Gemfile.lock`); outside a transaction the block runs at once.
- CONFIRMED `upstream_downstream.rb:211-213` comment: the lists must be expired AFTER the write, so a rebuild in between
  cannot read the old ids under the new stamp. Expiring after commit keeps that order, and is stricter: today the stamp
  moves while the new ids are still uncommitted and invisible to other connections.

## Proposal

Candidates:
1. **Expire after commit** (chosen): in `save_tracked_downstream`, wrap the `expire_deep_shared_lists!` call in
   `ActiveRecord.after_all_transactions_commit`. The users row is then written only after the board write commits, so
   no transaction that saves a board holds a user row. Covers every path, not just the starter copy. Risk: if the
   transaction rolls back, the lists are not expired (correct: nothing changed). A process crash between commit and
   the callback leaves a list stale until its next refresh (same as any after-commit work here).
2. **Don't build the button set inline on a non-content save** (in `post_process`, schedule it to `:slow` like a bulk
   copy). Shortens the 9-minute transaction (P8) and removes this lock for the starter copy only. Rejected as the fix
   for the lock: other inline paths would still hold user rows inside board-save transactions. Worth doing separately
   for P8.
3. Simplest alternative: make `registration_code` not save on a GET. Rejected as the fix: it removes one symptom
   (reads failing) but every real write (password change, board create) would still wait. Possible small follow-up.

## Test

`spec/models/concerns/upstream_downstream_spec.rb` (non-transactional group, scoped cleanup):
- Inside `Board.transaction`, a tracked save that changes `downstream_board_ids` issues no `UPDATE "users"` before the
  block ends (SQL notifications); after the block, the author's `boards_updated_at` has moved.
- A rolled-back transaction does not move it.
Mutation that must turn it red: call `expire_deep_shared_lists!` directly again.

## Open questions

- Proving the lock holder with `pg_locks` during a real sign-up would need a write on staging; not done.
- Production (lingolinq-prod) logs not read: starter-job duration and `users` timeouts there are unknown.

## Result

- Fix: `app/models/concerns/upstream_downstream.rb` `save_tracked_downstream` runs `expire_deep_shared_lists!` inside
  `ActiveRecord.after_all_transactions_commit`. Comment at `sharing.rb:62-66` corrected (the update does lock the row).
- Red first: the new spec's "only after the board save commits" example failed before the fix (1 `UPDATE "users"`
  inside the transaction). Green after.
- Falsified: put the direct call back, the example went red (`got: 1`), restored from my own copy; tree clean.
- Wider run: `upstream_downstream_spec`, `board_spec`, `board_downstream_button_set_spec`, `relinking_spec`,
  `sharing_spec`, `board_caching_spec`: 601 examples, 0 failures, 5 pending (existing). Includes the existing
  "expires the lists when a deferred tracking write lands", so the expiry still runs under transactional fixtures.
- Trace to the read: the lists are read by `Board.all_shared_board_ids_for` against `boards_updated_at`
  (`sharing.rb` comment at `:59-60`); the expiry now lands after the tracked write is visible to other connections,
  which is the order `upstream_downstream.rb:211-213` asks for.

## Not covered

- The 9-minute inline button-set build inside the star save (P8) is unchanged: the transaction is still long, it just
  no longer holds a user row. Separate fix.
- `User#registration_code` still saves on a GET (`user.rb:403-409`). With the lock gone that save is fast; left as is.
- The starter-copy path is covered by the mechanism test, not an end-to-end spec of `like_library_copy!`. Staging
  recheck after deploy: change a password within a minute of sign-up; expect a quick 200.

## Adversarial review of the fix (2026-12-12) and what changed

Verdict: approve with conditions, no Critical/High (report: `/tmp/claude-1000/s/909682524579/scratchpad/adversary-userlock-fix.md`,
may be cleared). Its three Low findings, each re-checked and applied here:
- **F1, a failure after the commit.** A raise in the deferred expiry would fail a request whose write already landed
  and skip later after-commit closures (activerecord `transaction.rb:298-324` runs them with no rescue). Now rescued,
  logged and retried in a job (`board.schedule(:expire_deep_shared_lists!)`). New example: "retries the expiry in a job
  when it fails after the commit".
- **F2, rows left behind.** The first version of the spec group ran outside transactions and left button sets,
  job_stashes and remote_actions on every run. The group now runs inside the fixture transaction: it is opened
  non-joinable, so `Board.transaction(requires_new: true)` is the outermost joinable transaction and runs its
  after-commit work on release (activerecord `active_record.rb:557-587`). Before/after row counts are now equal. The 30
  job_stashes and 30 orphan button sets the earlier runs (mine and the reviewer's, 05:02-05:14 UTC) left in the local
  test database were deleted with psql.
- **F3, only the helper was tested.** New example drives the real path: `root.star!` on a set with no button sets
  (the starter situation) builds them inline and tracks the set; no users-row write or lock inside the star save,
  and the expiry after it.
- Falsified again: expiry back inline -> 3 of 5 red; rescue removed -> the retry example red. Restored from my copy.
- Runs: the group 5/5; `upstream_downstream_spec`, `sharing_spec`, `board_downstream_button_set_spec`,
  `board_caching_spec`: 217 examples, 0 failures, 3 pending (existing).
- Still open (P8, not this PR): the same star-save transaction locks the tracked board and button-set rows for
  minutes. Staging recheck after deploy: also edit the starter home board within the first minutes of a sign-up.

## Review round 2 (2026-12-12)

Verdict: ship, one Low (report `/tmp/claude-1000/s/909682524579/scratchpad/adversary-userlock-round2.md`, may be
cleared). Confirmed: the retry job runs the real method, a deleted board is skipped, nothing loops, the log line
carries only the board id and the error class, and `rescue => e` does not catch `Rack::Timeout` (it subclasses
`Exception`). The Low: during a Redis outage the retry's own `schedule` raised out of the rescue. Fixed: the schedule
call has its own rescue that logs the error class; the earlier example now raises `ActiveRecord::StatementInvalid`, and
a new example has both the expiry and the schedule raise `Redis::CannotConnectError` and expects the committed save to
stand. Falsified: without the inner rescue the new example is red. Group: 6 examples, 0 failures. The reviewer's 4
leftover `remote_actions` rows in the local test database were deleted. Two review rounds done (CLAUDE.md default).

## Review round 3 (2026-12-12, Traci asked for a pre-push review)

Verdict: ship (report `/tmp/claude-1000/s/909682524579/scratchpad/adversary-prepush.md`, may be cleared). The inner
rescue, the log lines and the `schedule` stub were confirmed; 218 examples, 0 failures, 3 pending. One Low applied: the
lesson now carries the after-commit caveat (a raise there fails a committed request and skips later blocks).
