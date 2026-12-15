# P8 fix B: like the sign-up starter copy without building its button set inline

Date: 2026-12-15. Branch `traci/fix/starter-like-no-inline-build`, from `origin/develop` at `5a3108a04`.
Diagnosis and candidate fixes: `~/lingolinq-handoff/2026-12-13-p8-copy-speed/PROPOSAL.md` (local, not in the repo).
Learnings consulted: `learnings-archive/2026-12.md` line 752 (#1542: the build moved to after commit; it still runs
inline in the job).

## Problem

A new account's starter copy job (`Progress.perform_action` -> `User#copy_board_to_library` with `like_copy`) ran
for 464 to 635 s on staging and production, although the copy itself took about 10 s. The rest was one save: the
like (`like_library_copy!` -> `Board#star!` -> `save`). The copy's button set was still queued on `:slow` (one worker,
busy with this job), so `post_process` asked for it to be built inline after commit (`board.rb:1325`,
`build_missing_buttonset`). That build tracks the set, which saves each child, and each child save builds its own
set inline and rebuilds the root's set: about N squared work for an N-board starter (94 boards on staging).

## Facts (CONFIRMED at origin/develop 5a3108a04)

- Read: `user.rb:4235-4243` `like_library_copy!` calls `copy.star!(self, true)`; `board.rb:214-222` `star!` saves with
  post-processing; `board.rb:1310-1326` no set + no content change -> `@build_buttonset_after_commit`;
  `board.rb:1345-1350` `build_missing_buttonset` -> `BoardDownstreamButtonSet.update_for(root, true)` inline.
- Shapes: the copy is a real board row (never a shallow clone, `@sub_id` nil) found by home-board id or newest
  `parent_board` copy; it may already be liked (retry), or have no set yet (normal), or have one (retry after the
  `:slow` build ran).
- What skipping `post_process` drops for a like save: `notify('board_buttons_changed')` and `update_affected_users` /
  `current_library` run only when buttons or links changed (`board.rb:1258,1284-1285`); `map_images` has nothing new;
  `schedule_downstream_checks` runs only when downstream ids changed (`upstream_downstream.rb:415-424`); the set build
  is the thing removed. `Board#star` itself schedules `remember_starred_board!` (`board.rb:209`), which feeds the
  offline sync's liked boards.
- The copy's set is still built: `copy_for` saves the new root as a brand-new copy, so `post_process` queues
  `BoardDownstreamButtonSet.schedule_for(:slow, :update_for, root, true)` (`board.rb:1312-1321`). That is how the six
  other library copies of every sign-up get their sets today.

## Red test first

`spec/models/user_starter_board_spec.rb`, "with a starter that links to other boards" (starter -> middle -> leaf):
1. "builds no button set inside the copy job": `expect(BoardDownstreamButtonSet).to_not receive(:update_for)`.
   Red at 5a3108a04: received `update_for(<copy>, true)` from `board.rb:1350 build_missing_buttonset`.
2. "leaves the copy's button set to the queued job ...": no set right after the job; the `:slow` `update_for` is
   queued; after the queues run, the set exists, `downstream_board_ids` names only the person's two copies, and the
   liked list holds the copy. Red at 5a3108a04: the set already existed (built inline).

`star!`, `post_process` and their specs (`board_spec.rb` star examples, `upstream_downstream_spec.rb:505-548`) are
unchanged: they specify that a plain like builds a missing set, which stays true everywhere else.

## Progress

- [x] Worktree, red tests (2 of 8 red for the stated reason).
- [x] Fix in `like_library_copy!` (`user.rb`): an already-liked copy returns at once; otherwise
  `copy.star(self, true).save_without_post_processing` under the same `job:star_user` whodunnit as `star!`.
  Starter spec 8/8.
- [x] Falsify: the red run above IS the `star!` version (base code). Mutant "like set but not saved" (drop
  `.save_without_post_processing`): 5 of 8 red.
- [x] Wider run: `user_starter_board_spec user_board_provisioner_spec signup_copies_spec progress_spec board_spec
  upstream_downstream_spec user_spec board_downstream_button_set_spec`: 998 examples, 0 failures, 12 pending.
- [ ] Adversarial review, preflight, PR.

## Adversarial review of f6d5e1930 (2026-12-15): ship with changes; work paused

- CONFIRMED (re-run by me, `/tmp/claude-1000/s/598562773366/scratchpad/p8/probe_travel_spec.rb`): the `:slow`
  `update_for` this fix relies on returns early at `board_downstream_button_set.rb:455` when it runs more than 5 s after
  it was queued. `find_or_create_by` (`:450-451`) has just created the set, so `set.updated_at` is newer than the job's
  `last_scheduled_stamp`. Result at a 60 s delay: set exists, `full_set_revision` nil, 0 buttons. At 0 s delay (what
  `Worker.process_queues` does in specs) it builds normally, which is why the new spec passes.
- So on a busy single worker the starter's set stays empty, and the first `/buttonsets/:id/generate` (opening the board,
  Find a Button, sync) runs `generate_for` -> `update_for(root, true)` with the guard off: the same N-squared cascade
  (reviewer's probe: 13 `update_for` calls for a 6-board starter, identical to the old like). Fix B MOVES the cascade from
  sign-up to first use; it does not remove it. Not worse than base, but not a P8 fix.
- This also applies today to every copy whose set is deferred to `:slow` (the other six library copies, API copies), and
  it contradicts PROPOSAL.md's ASSUMED "574 deferred builds were cheap": most were likely these early exits.
- Lows: whodunnit and the early return are not pinned by a test.

Next step (needs a decision, see the end-of-turn report): fix the guard so a set created in this call (or one never
built, no `full_set_revision`) is built, AND candidate C (no repeated root rebuilds within one job), with red tests:
the delayed-run variant (`travel(60.seconds)` before the queue run) and C's rebuild count. Then measure on staging.
Not pushed.
