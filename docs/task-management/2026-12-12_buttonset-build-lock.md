# A board save that builds a missing button set holds the owner's account row for minutes

Branch `traci/fix/buttonset-build-outside-save` (from `origin/develop` 1bb9a5edd). Found while testing the
KAN-29 board-copy fixes on staging (2026-12-12).

## What people see

A new communicator signs up and taps "Start talking now". About a minute later they get "We couldn't set up
your board" and the board picker; the server has no home board, while the sidebar shows Vocal Flair 60.

Staging, 2026-12-12: two `PUT /api/v1/users/self` (the home-board save) returned 500 after 15 s (18:28:43 and
18:30:00 UTC), ActiveRecord 14,960 ms in 5 queries, stack ending at `processable.rb:25` (`obj.save`).
`pg_locks` at the same time: one backend in a transaction for 470 s holding `RowExclusiveLock` on `users`,
reading `boards` and `button_images`: the Vocal Flair 60 signup copy job (started 18:28:30).

Local reproduction (staging code, d7c121650): the starter copy run through `Progress.perform_action` held one
transaction for 125.65 s (48,628 statements, 7 `users` writes). A second process saving the same account's
home board with a 15 s statement timeout failed 5 times in a row; the job took 129.3 s.

## Fact sheet

**(a) Where the lock is taken.**
- CONFIRMED `lib/user_board_provisioner.rb:67`: the starter's signup copy carries `like_copy`.
- CONFIRMED `app/models/user.rb` `copy_board_to_library` calls `like_library_copy!` after copying, and that
  calls `copy.star!(self, true)`; `Board#star!` saves the board (`app/models/board.rb:214`).
- CONFIRMED `app/models/board.rb:68` `after_save :post_process` runs inside that save's transaction.
- CONFIRMED `post_process` (`board.rb` ~1289-1323): when the board has no button set and neither
  `async_during_bulk_copy` nor `async_new_copy` holds, it calls `BoardDownstreamButtonSet.update_for(id, true)`
  inline. For the like save neither holds: `star!` is not a new board, and `board_set_copier.rb` resets
  `Thread.current[:bulk_copy_in_progress]` when the copy ends.
- CONFIRMED by the local trace: `update_for` -> `track_downstream_boards!`
  (`board_downstream_button_set.rb:446`) -> `update_setting(..., :save_tracked_downstream)`
  (`upstream_downstream.rb:187`) -> `expire_deep_shared_lists!` (`upstream_downstream.rb:218`) ->
  `User.where(id:).update_all` (`app/models/concerns/sharing.rb:70`). That row is the board owner (`sharing.rb:68`),
  the new account. Its comment ("no row lock") is wrong: an UPDATE locks the row until the outer transaction ends.
- My first reading named `check_content_overrides` (`board.rb:642`); the adversarial review showed it only
  edits in memory (`board_content.rb:265`, `skip_save`) and is merely the first SQL after BEGIN. Corrected.

**(b) The shapes.** On a save that reaches `post_process`:
1. button set exists, content changed -> `schedule_for(:slow, :update_for)`; no inline work.
2. button set exists, no change -> skip.
3. no button set, bulk copy running or a brand-new copy -> `schedule_for(:slow)`.
4. no button set, otherwise (an existing board whose set is missing: the like save, a user's edit or star of a
   fresh copy before the :slow job ran, a from-scratch new board) -> inline `update_for` INSIDE the transaction.
   Only shape 4 is the bug. `save_without_post_processing` skips all of this.
Writers of "no button set": the deferred builds in shape 3 (until the :slow job runs), and any deletion.

**(c) Cross-file claims checked.**
- Specs run in a transaction (`spec/spec_helper.rb:81`, `use_transactional_fixtures = true`), so "inside the
  save's transaction" is `open_transactions` = outside depth + 1.
- The existing spec "still builds the buttonset inline for a brand-new board with no downstream hierarchy"
  (`spec/models/board_spec.rb` ~2534) expects `update_for` during `b.save`. Commit callbacks run in transactional
  specs on this Rails, so a build moved to after-commit still happens during `save` there. To confirm by running.
- Rack::Timeout is `service_timeout: 16` (`config/initializers/rack_timeout.rb:1`); staging logs show 15000 ms.

## Red test

`spec/models/board_spec.rb`, post_process: "builds a missing buttonset after the save's transaction commits, not
inside it". A board with its button set removed is starred (`star!`, as `like_library_copy!` does); `update_for`
is wrapped to record `open_transactions`. Today: `[2]`, expected all `1`. Red for that reason.

Not in the test: a write to `users` inside the save. Two setups (linked child board; a stale downstream list)
did not make tracking change `downstream_board_ids`, so `expire_deep_shared_lists!` never ran in the spec. The
`users` write is confirmed by the local trace and staging `pg_locks`, not by this spec.

Mutation that must turn it red: put the inline `update_for` back in `post_process` (after_save).

## Proposal

**A (recommended): run the shape-4 build after commit.** `post_process` decides as now; in shape 4 it sets a
flag instead of calling `update_for`, and an `after_commit` callback does the existing build block (update_for,
reload, the rescue that falls back to `:slow`), then clears the flag. The build still happens in the same
request or job, before it returns, so nothing that relies on a set existing after a from-scratch save changes;
it just no longer holds the save's row locks. An outer transaction defers it to the outer commit; a rollback
skips it (nothing saved). Clear the flag on rollback too.

**B: always defer shape 4 to `:slow`.** Simplest. Rejected: a from-scratch board would have no set until the
worker runs, and the existing spec that pins the inline build would have to change (needs approval; the
behaviour it protects is intended).

**C: make the like not run post-processing** (`like_library_copy!` stars with `save_without_post_processing`, or
the star goes to its own job). Rejected as the only fix: it removes the signup case but leaves shape 4 for a
person who stars or edits a fresh copy from the web, where the same inline build can run for minutes inside
the request's transaction and lock their row (and hit the 16 s timeout). May still be worth adding.

Also: correct the `sharing.rb:63-64` comment.

## Proposal review (2026-12-12) and what changed

Verdict: proceed with A, with changes. Checked myself:
- CONFIRMED a save that changes nothing still fires commit callbacks: activerecord 7.2.3
  `persistence.rb:905-907` sets `@_trigger_update_callback = true` when no attributes changed.
- CONFIRMED `config.load_defaults 7.2` (`config/application.rb:63`), so commit callbacks run in declaration
  order; the new one is declared first so the build still precedes the sounds and folder-cascade callbacks.
- Accepted: the first red test could be passed by a `star!`-only fix. Added examples: an ordinary edit (red),
  a save inside an outer transaction (red: built inside it today), a rollback (red: built and kept today), and a
  save that changes nothing (green before and after, guarding that the build is not dropped).
- Accepted as risks below: two in-memory copies of one board in one transaction; a cut-off build now keeps
  its partial work.
- C (the like without post-processing) kept as a separate follow-up: after A the signup job still runs the
  build itself (about 2 minutes locally) although the bulk copy already queued it on `:slow`.

## Result

- `post_process` sets `@build_buttonset_after_commit` in shape 4; `after_commit :build_missing_buttonset`
  (declared first) runs the old block unchanged; `after_rollback :forget_missing_buttonset_build` clears it.
- `spec/models/board_spec.rb` + `spec/models/board_downstream_button_set_spec.rb`: baseline 395 examples,
  4 failures (the 4 new red examples), 4 pending; with the fix 395 examples, 0 failures, 4 pending.
- Falsified: develop's `board.rb` restored, the 5 new examples: 4 failures; fixed file restored from a copy.
  Not covered by a test: removing the `after_rollback` clear (a stale flag would only add a build the board
  still needs on a later commit).
- Real case, local, fixed code: home-board save during the Vocal Flair 60 signup copy succeeded in 0.02 s; the
  job ended 97 s later. Before: 5 saves, each failed at the 15 s statement timeout.
- `sharing.rb` comment corrected: the UPDATE does lock the row.

## Risks and open questions

- Two different in-memory instances of the same board saved in one outer transaction: under 7.2 defaults only
  the last saved instance gets commit callbacks (`run_commit_callbacks_on_first_saved_instances_in_transaction`
  false), so a flag on an earlier instance would be dropped. No code path does this today (review, by grep).
- A build cut off mid-way (timeout, worker killed) now keeps its partial writes, since the board save already
  committed; before, the whole save rolled back. The rescue requeues on `:slow` for exceptions; a SIGTERM does not.

- Resolved: commit callbacks fire for a save that changed nothing (above, and the green example).
- Resolved by the review's grep (not exhaustive): no board save in app/ or lib/ runs inside an outer
  transaction that reads the button set before commit.
- A large set's inline build in a WEB request can still exceed the 16 s timeout after commit (pre-existing,
  not made worse; the board is now saved first).
- Exceptions raised in `after_commit` propagate on Rails 7.1+; the existing rescue covers `update_for`.
- Not verified: whether production signups hit the timeout (needs a `prod-logs` grant). Production has the same
  code (`main` has `like_library_copy!` and the same `post_process`) and the signup copies on.

## Second review: /adversary-review-local (2026-12-12, local substitute)

Two read-only slices (callback mechanics; callers and reachability) on `bdb4ff388`. Not the canonical
`/adversary-review`. Nothing Critical, High or Medium. Each finding checked by hand:

- Low, CONFIRMED by reading: in a job, a shape-4 save that also sets `@track_downstream_boards` or
  `@buttons_affecting_upstream_changed` now schedules one extra delayed downstream track.
  `schedule_downstream_checks` (`board.rb:1338`, `upstream_downstream.rb:394-402`) reads `last_tracked` before
  the build refreshes it; the inline build's reload used to run first. The like save (`star!`) sets neither flag.
  No data effect; adds a queued job.
- Low, PLAUSIBLE: correction to "no code path does this today" above. `BetaSeed.rebuild_content_boards!`
  (`lib/beta_seed.rb:364`, rake `lingolinq.rake:89`) creates boards with `Board.process_new` inside an outer
  transaction, so their builds wait for that commit (intended). If any of those boards is also saved through a
  second instance in the block, its build is dropped until a later save. Not traced; `ensure_public_board!`
  (`beta_seed.rb:480`) reuses the same instance. Seed task only (dev, staging).
- Low, PLAUSIBLE: inside an outer transaction, the after-commit `reload` drops in-memory edits made after `save`
  and before commit. No caller found that does this.
- Low, CONFIRMED mechanism: if `update_for` fails and the rescue's `schedule_for` also raises, the save stays
  committed and later commit callbacks in that transaction are skipped (before: the save rolled back). Needs
  Redis down, which the later callbacks also need.
- Checked clean: no recursion (flag cleared first; the build's own saves take the "exists" branch or skip
  post-processing); callback order holds; `reload` keeps the instance variables later callbacks read; specs
  run `after_commit` under transactional fixtures (`spec_helper.rb:81`); the new examples fail on base except
  the no-change guard; duplicate concurrent builds are safe (unique index, `db/schema.rb:191`).
