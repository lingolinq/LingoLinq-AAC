# P8 fix B: like the sign-up starter copy without building its button set inline

Date: 2026-12-15. Branch `traci/fix/starter-like-no-inline-build`, from `origin/develop` at `5a3108a04`.
Diagnosis and candidate fixes: `~/lingolinq-handoff/2026-12-13-p8-copy-speed/PROPOSAL.md` (local, not in the repo).
Learnings consulted: `learnings-archive/2026-12.md` line 752 (#1542: the build moved to after commit; it still runs
inline in the job).

## Problem

A new account's starter copy job (`Progress.perform_action` -> `User#copy_board_to_library` with `like_copy`) ran
for 538 to 547 s on staging and 464 to 556 s on production, although the copy itself took about 10 s. The rest was one save: the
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

## The full fix: plan (2026-12-15, before review)

Traci: "we need a real fix ... ensure that the button sets are built so that Find a Button works on a new account".
Goal: after a sign-up, every copied library set's button set is BUILT (lists the buttons of every board in its tree)
without anyone opening a board, and no job runs the N-squared cascade.

### Measured (probe `/tmp/claude-1000/s/598562773366/scratchpad/p8fix/probe_cascade_spec.rb`, scratch)

Copy of a 10-board tree (root -> 3 folders -> 2 leaves each), then `update_for(copy_root, true)` in a job with no
queued-at time (`last_scheduled_stamp` nil: Progress jobs, generate_for, the old like): 19 `update_for` calls, the
ROOT set fully built 10 times (21 `detach_extra_data` calls), every other set once.
- 9 child builds come from `board.rb:1350` `build_missing_buttonset` (6 of them reached through
  `upstream_downstream.rb:396`, tracking saving the child), one per board: needed (each board gets its set).
- 9 root rebuilds come from `board_downstream_button_set.rb:519`: after a child's set is built, its source (the root's
  set) is "older" than the child's (`do_update` at `:491`, `bs.updated_at <= set.updated_at`), so the root is rebuilt.
  Always true for a set just made. This is the N-squared part.
- `full_set_revision` is an MD5 of every downstream board's revision (`upstream_downstream.rb:143`), so a set built
  at the board's current `full_set_revision` is current for the whole tree.

### Parts

1. **The queued `:slow` build really builds** (`bdbs.rb:455`). Today: `return if last_scheduled_stamp &&
   (set.updated_at - 5) > last_scheduled_stamp`, checked right after `find_or_create_by` creates the set, so a job
   running > 5 s late returns with an empty set. Change: skip only a set that was already BUILT before this call
   (it had `data['full_set_revision']` when found) and was updated after the job was queued. A set created now, or an
   empty one left by an earlier early return, is built.
2. **No repeated rebuild of the same set within one top-level build** (candidate C). `update_for` keeps, for the
   duration of its OUTERMOST call only (`Thread.current`, set on entry, cleared in `ensure` by the call that set it),
   which sets it has built and at which `full_set_revision`. At the same check point, a set already built in this call
   at the board's current `full_set_revision` returns at once. A changed board in the tree changes the revision, so it
   is rebuilt. Nested calls (after-commit builds during tracking, `:519`, `:476-477`) share the memory; separate jobs
   and requests never do (no Worker or spec_helper change needed).
3. **Fix B** (already on the branch): the starter's like saves without post-processing, so the sign-up job is ~10 s.

Together: the sign-up job ends in ~10 s; the starter's queued `:slow` build (part 1) builds its full set once, with
each child built once (part 2); the six other library copies' queued builds also really build; the app's on-demand
`generate_for` (guard off) costs one build per board instead of N squared.

### Red tests (before any code change)

- `spec/models/user_starter_board_spec.rb`: after `copy_board_to_library` with `like_copy`, run the queues 60 s late
  (`travel`): the copy's set is built and lists the buttons of all its boards (root + folder + leaf). Red today
  (0 buttons). Same for a library copy without the like.
- `spec/models/board_downstream_button_set_spec.rb`: (a) the `:slow` job run late on a set it creates builds it; (b) a
  set already built after the job was queued is still skipped (the guard's purpose kept); (c) building a fresh copy's
  set in a job with no queued-at time builds the root's set once (count), every child once; (d) a board changed
  between two top-level builds is rebuilt (memory does not outlive the call); (e) within one call, a revision change
  rebuilds.
- Falsify each: remove part 1 / part 2 in turn; the matching tests go red.

### Risks to check in review

- `update_for` is a listed hotspot; other callers (`Board#post_process` deferred builds, `flush_caches`,
  `schedule_update`, `generate_for`, relinking) must behave the same apart from fewer repeated builds.
- Returning early with the memory: what callers do with the return value (`set` vs `nil`).
- The ensure-scoped memory under an exception mid-build (cleared; next call rebuilds).
- After part 1, `:slow` jobs that used to exit at once now do real work: worker time per sign-up rises from ~0 to the
  real cost of seven set builds (measure on staging).

## Plan review (2026-12-15): sound with changes; implementation

Changes adopted from the plan review: part 1's "already built" marker is `has_buttons_defined? || source_id` (an
'outdated' set is rebuilt); test (c) runs with no surrounding transaction (production has none, so after-commit builds
nest inside the call) and counts builds by `generate_defaults(true)`; children are asserted to point at the root's
set. Not adopted, disclosed: when queued jobs run within 5 s of being queued (a second idle worker), a child's own job
still rebuilds the root through `:491`/`:505`; on the single production worker the seven copy jobs run on `:priority`
first, so the children's `:slow` jobs run late and part 1 skips that.

Implemented: `update_for` is a wrapper that owns the per-call memory (`BUILT_IN_CALL`) and calls `update_for_in_call`
(the old body); the memory is checked at the guard point and recorded after a step-1 pointer save and after step 3.

Results: new bdbs tests 4/4 (root built once, children point at it; late queued build builds; built-after-queued set
still skipped; a later call rebuilds). Wider run (bdbs, starter, provisioner, board, upstream_downstream,
button_sets controller, relinking, board_set_copier, progress): 566 examples, 2 failures, 5 pending. The 2 failures
are the two new starter tests' revision assertion.

Revision label (CONFIRMED by trace, probe_drift_spec.rb in scratch): the first tracking of a fresh copy reads the
copy's `downstream_board_ids`, copied from the original (`board_cloner.rb:110`; relinking remaps only direct
children), so it hashes in the originals' revisions; the set is built at that revision; a later tracking pass
(`upstream_downstream.rb:385`) walks the copy's own boards and gets another revision. Pre-existing. Effect: the first
Find a Button use sees a mismatch and asks for one build (no cascade now). Decision on fixing it: Traci.

## Code review of f15230654 (2026-12-15): ship with changes; needed parts = fix B + part 2

Verified myself before acting:
- CONFIRMED: part 1's "already usable" check is false for every built set in production. Nothing writes
  `data['extra_url']`; a set stored remotely has `buttons` deleted (`extra_data.rb:54-59`); production sets
  `REMOTE_EXTRA_DATA` (`deploy-cloudrun.yml`), specs never do. So part 1 would rebuild sets the old guard skipped, and
  its test passed only because test storage keeps buttons inline. And it changes nothing the person sees (the set's
  revision still differs, so the first open rebuilds anyway). Part 1 REMOVED; the guard is develop's again.
- CONFIRMED: opening a board asks for its set right after it is drawn (`routes/user/board-detail.js:456-466`); a
  missing set is built by `generate_for` on `:priority`, before the copy's `:slow` work. That build was the cascade;
  part 2 makes it one build.
- CONFIRMED: Find a Button uses the board's set only when its revision matches the board record
  (`components/find-button.js:320-333`), else walks up to 60 boards in the browser (`:17`).

Final shape: fix B (`user.rb like_library_copy!`) + part 2 (`update_for` wrapper with the per-call memory).

Tests (rewritten to the production order; the two starter tests are new on this branch, not an existing spec):
- `user_starter_board_spec.rb` "the first open builds the liked starter / library copy's set once, with every board's
  buttons": the sign-up copy, then `generate_for` as the first open's `:priority` build, BEFORE the copy's queued work:
  root built once, every set at most once, set at the board's revision, every board's buttons; then the queued work run
  60 s late: the set keeps its buttons.
- `board_downstream_button_set_spec.rb` "building a fresh copy's sets": root built once with no surrounding
  transaction, children point at it; a set built after the job was queued is still skipped (develop's guard); a later
  call rebuilds.
- Mutants: part 2 disabled (`built_in_this_call?` false): both starter tests red (3 root builds for 3 boards) and the
  bdbs root-once test red (10 for 10). Fix B reverted: the two "builds no button set inside the copy job" tests red
  (reviewer's run). Files restored (cmp).

Wider run on the final code (bdbs, starter, provisioner, board, upstream_downstream, button_sets controller,
relinking, board_set_copier, progress, user, json_api/button_set): 1097 examples, 0 failures, 12 pending.

Follow-ups (not in this PR):
- The first-open rebuild of a fresh copy downloads the root set from S3 about four times per board
  (`board_downstream_button_set.rb` step 1 `bs.buttons(false)` and `:95`): bytes grow with the square of the board
  count. Reviewer's probe: 101 GETs, 1.56 MB for 26 boards. Load the root set once per outermost call. Measure the
  94-board starter on staging first.
- When the first open lands within 5 s of the copy's queued jobs, each child's `:slow` job rebuilds the root
  (`:491`/`:505` do_update). Pre-existing; de-duplicate the queued `update_for` jobs or change the check.
- The copy's first tracking hashes the original's deeper boards (`board_cloner.rb:110` copies `downstream_board_ids`),
  so a board record loaded before the first-open build carries a different revision than the built set, and Find a
  Button may walk 60 boards in the browser in the first session (94-board starter). Pre-existing; needs a browser check
  on staging after deploy.

## Follow-ups brought into this PR (Traci, 2026-12-16): findings before any fix

Merged develop 1a18f3704 (clean). Probes are scratch, under `/tmp/claude-1000/s/598562773366/scratchpad/p8f1/` and
`p8fix/`, transactional.

**Correction.** The "revision label" cause written above (the cloner's copied `downstream_board_ids` hashing the
originals) is WRONG. Logging the hash input of both tracking passes (`upstream_downstream.rb:143`): the first pass
hashed ROOT, copy leaf, copy middle (all copies, no originals); the second hashed ROOT, the copy leaf under a DIFFERENT
revision, copy middle. The real cause is F3 below.

### F1. A fresh copy's first-open build downloads the root's set from S3 about 4 times per board (CONFIRMED)

Probe `p8f1/probe_s3_spec.rb` (production storage: `REMOTE_EXTRA_DATA` on, fake in-memory S3, leaves with 6 buttons):

| Boards | S3 GETs | Bytes | Time (test) |
|---|---|---|---|
| 10 | 37 | 0.50 MB | 2.9 s |
| 26 | 101 | 4.34 MB | 7.2 s |
| 49 | 193 | 16.4 MB | 13.4 s |

Downloads grow with N, bytes with N squared. Sites (per child board):
- `board_downstream_button_set.rb:505` (x2): `brd.board_downstream_button_set` twice to compare revisions;
  `Board#board_downstream_button_set` always runs `assert_extra_data` (`board.rb:249`), which downloads.
- `:510`: the same lookup again for the buttons step 1 needs.
- `:95` via `:32`: the child's own `generate_defaults` reads `buttons`, which loads its source (the root's set) again.
Extrapolation (ASSUMED): the 94-board starter, up to 60 buttons a board, is hundreds of MB downloaded and decrypted in
one job; likely part of P18's memory pressure.

### F2. A child's queued `:slow` job can rebuild the root's set (reviewer's probe; production reach PLAUSIBLE, low)

When the root's set is built within 5 s after a child's job was queued, that job is not skipped by the guard, and step
1's `do_update` (`:491`/`:505`, "source older than my set") rebuilds the root. Separate jobs, so part 2's per-call
memory cannot help. Reach: the copy's `:slow` jobs are queued during the copy job and run after every `:priority` job
(the other six library copies, the first open's build), so most run more than 5 s late; the last few children are the
ones at risk.

### F3. A copied board's revision changes on its first later save, with no content change (CONFIRMED)

Probe `p8fix/probe_rev_spec.rb`: `Board.create` ends with 2 revision hashes and a plain save keeps the revision;
`copy_for` ends with 1 hash, and a plain save changes the revision (`1c5576` -> `ef4661`). The revision hash includes
`global_id` (`board.rb:972`), which is nil before the first insert (CONFIRMED: `Board.new.global_id` is nil). ASSUMED:
a normal create gets a second hash from a second save in its create path; the set copier's leaves are saved once.
Effect: the first-open build tracks the root with the leaves' first (no-id) revisions, the same build's tracking then
saves the leaves (new revisions), so the root's `full_set_revision` no longer matches its new set; the next open sees a
mismatch, gets no URL (`url_for` `:208`) and rebuilds; Find a Button meanwhile walks up to 60 boards in the browser.

### Candidate fixes (for review before any code)

- F1a: step 1's revision checks and pointer checks read the set record without downloading its buttons (a lookup
  without `assert_extra_data`); download only where buttons are read. About 2 fewer GETs per child.
- F1b: inside one outermost `update_for` call, download a set's S3 copy once (keyed by its S3 path and
  `extra_data_revision`) and reuse it; freed when the call ends. Brings the root to about one download per call.
  Risk: shared mutable arrays; a set re-uploaded within the call (key by revision).
- F2a: step 1 rebuilds the source only if this board's content changed after the source was built (store
  `data['built_at']` at step 3; compare with the board's latest revision time); sets without `built_at` keep today's
  rule. Keeps edits reaching the root's set. Depends on F3 (a spurious revision change looks like an edit).
- F3a: right after a board is first inserted, if its revision was computed without an id, recompute it with the id and
  store it (`update_columns`, no callbacks), so a copy's revision is stable from creation. Only new boards change.
- F3b (rejected for now): drop `global_id` from the revision hash. Every board's revision would change on its next
  save, and every device would re-download those boards once.

## Review of the F1-F3 findings (2026-12-16) and what I verified

Verified myself (CONFIRMED):
- `buttons_starting_from` sets `depth` on the cached buttons in place (`board_downstream_button_set.rb:145-148`): a
  shared cache must hand out copies.
- F3's cause is two hash inputs that are not final at the first insert: `global_id` (nil) and `public` (nil on a copy,
  `board_cloner.rb:138`; defaulted at `board.rb:989`, after the hash at `:972`). Not the cloner's downstream list.
- Find a Button compares the set's revision with the BOARD RECORD's `full_set_revision` (`find-button.js:317`, `:322`,
  `:330`); the client's set load reloads the set, never the board record (`buttonset.js:1312-1335`).
- **Regression introduced by fix B** (probe `p8fix/probe_root_rev_spec.rb`, develop vs this branch, same tree):
  develop: when the sign-up job ends the copy's root is TRACKED (`settings['full_set_revision']` "7dce7b24ef-3", the
  board JSON serves that). Branch: not tracked; the board JSON serves `current_revision` (32 hex), which no built set
  ever carries. The old like's inline build tracked the root; fix B removed the tracking with the build. So with fix B
  alone, a new account's Find a Button would never match its set and walk 60 boards. Must be fixed in this PR.

Reviewer's other results: F1 stands (floor is `:95` via `:32`, the child's own save); F1a would break set pointing in
production (`has_buttons_defined?` false without the S3 body) -> dropped; F1b is the fix, with copies handed out and a
key of set id + `extra_data_private_checksum`; F2 real but needs 2+ workers and an immediate open -> follow-up; F3's
stale label appears only at the root's next tracking (about 72 h), cost one cheap rebuild.

## Plan, second part (before code)

- **T. Track the copy's root in the copy job, without building.** In `User#copy_board_to_library`, after
  `copy_board_links`, run the new root's `track_downstream_boards!` with `Thread.current[:bulk_copy_in_progress]` on
  (restored after), so the saves tracking makes defer their set builds to `:slow` (`board.rb:1302-1321`) as during the
  copy. Restores develop's "tracked when the job ends" for the starter, without the cascade, and gives the other library
  copies the same. Red test: after the sign-up job, `settings['full_set_revision']` present and the board JSON serves
  it; and after the first open's build, the set's revision equals the board JSON's.
- **F3a. A new board's revision is final from its first insert.** Extract the revision hash (`board.rb:972`) into one
  method; in an after_create, recompute it (id and public now final) and, if it differs, write `current_revision` with
  `update_columns` (no callbacks; settings untouched, per the reviewer's probe). The in-memory `revision_hashes` gets the
  same value, so a later save with no change appends nothing new to `current_revision`. Red test: a `copy_for` copy and a
  set copier leaf keep their revision across a plain save; the set built at the first open still matches after the
  root's next tracking.
- **F1b. One S3 download per set per build.** In `BoardDownstreamButtonSet`, `assert_extra_data` consults a cache that
  exists only inside the outermost `update_for` call (the `BUILT_IN_CALL` scope), keyed by set id +
  `extra_data_private_checksum`, holding the decrypted buttons and handing each caller a copy (`map(&:dup)`). Red test
  with production storage (`REMOTE_EXTRA_DATA`, fake S3): GETs during a 26-board first open at most a small constant.
- Follow-ups, not here: F2; `board.rb:1292` downloads a board's whole set on every post-processed save only to check it
  exists; `extra_data.rb:253-255` 3 s timeout with `rescue nil`.

## T built (2026-12-16): the like tracks the copy again, builds deferred

`User#track_liked_copy`, called by `like_library_copy!` right after the like: tracks the liked copy if it has no
`settings['full_set_revision']` yet, with `bulk_copy_in_progress` on (previous value restored in `ensure`), so
tracking's saves of the copied boards defer their set builds to `:slow`. Same scope as what fix B removed (the like's
paths: new copy, retry, the home-board copy).
Red first (`user_starter_board_spec.rb`): "leaves the liked copy tracked when the sign-up job ends ..." (nil before)
and the first-open test's new check that the set's revision equals the revision the board JSON served before the open
(set `6b06281822-3` vs served `b7bf05f2…` before). Green after: 11/11. One unexplained failure seen once in a full
run of this file (a `super` error inside `linked_starter`'s `Worker.process_queues`), not reproduced in two more full
runs or alone; watching for it.

## Plan review 2 (2026-12-16): sound with changes; T gaps fixed

Verified myself: on a 4-level tree (probe `p8fix/probe_deep_spec.rb`) the copy's root, tracked by T, listed 1 original
board among 4 and its revision ended `-5` instead of `-4` (relinking remaps only direct children,
`relinking.rb:113`). Fixed in `track_liked_copy`: an untracked copy's `downstream_board_ids` is cleared before
tracking, so tracking walks the copy's own links. Also from the review: the track runs before the already-liked early
return (a retry after a job that died between the like and the track), and a tracking error is logged, not raised
(the copy succeeded; a failed job would make the app copy again). New red tests, each red before: "tracks a deep starter
copy with only the person's own boards", "tracks an already-liked copy that was left untracked", "keeps the copy job a
success when tracking fails, and puts the bulk-copy flag back". Starter spec 14/14.
Reviewer's other result: T also removes the first-open cascade and its downloads when the open comes first (26 boards:
101 GETs / 4.3 MB -> 2 GETs / 0.09 MB). F1b is still needed for the order "queued jobs first, then the open" (26
boards: 27 GETs / 1.16 MB; 49: 51 / 4.34 MB, from `:95` via `:32`). F3a: build its hash from the grid
`generate_defaults` normalises (copies keep buttons and grid in BoardContent), not from settings.

Wider run on 46171ef2a with no other test process: 1111 examples, 0 failures, 12 pending. The 3 failures in the
earlier run (board_spec.rb:5114, relinking_spec.rb:423 and :1274, incl. a users.user_name deadlock) came from a reviewer
probe running rspec at the same time on the same test DB and Redis (shared Resque queues); all three pass alone and in
this run. Lesson: never run two rspec processes against the test DB at once.

## F3a built (2026-12-16): a new board's revision is final from its first insert

`Board#revision_data_hash` (one place for the hash); `generate_defaults` keeps the normalised grid and translations it
hashed (`@revision_inputs`); `after_create :finalize_first_revision` recomputes with the final id and public and writes
only the `current_revision` column (`update_columns`), plus the in-memory last revision entry. Settings are not
written (the reviewer's probe: a settings write breaks `board_spec.rb:2508`).
Red first: `board_spec.rb` "first revision" "keeps a copy's revision across a save with no change" (copy 1c5576 ->
e686e6 before); `user_starter_board_spec.rb` first-open tests now also run the root's next tracking (+73 h) and require
the set and the board to still match, and the liked copy's revision to equal what its board JSON served before the open
(red before: set 0cee6f… vs board 1185e8… style mismatches). Guards that pass before and after: a new board keeps its
revision; a real button change still changes it. Starter + board specs: 337 examples, 0 failures.

## F1b built (2026-12-16): one S3 download per set per build

`BoardDownstreamButtonSet.in_one_call` is the scope of one build (both per-call memories, cleared in `ensure` by the
outermost call); `update_for` runs in it. `assert_extra_data` (override, BDBS only) reuses a download made earlier in
the call, keyed by set id + private URL + `extra_data_private_checksum`, hands each reader its own copy of every button,
and keeps only a download that decoded to a list.
Red first (`board_downstream_button_set_spec.rb` "downloads during one build", production storage, fake S3): 26-board
copy, queued work run late, then the first open: 27 GETs before, at most 3 after; a failed download is tried again by
the next reader; a later call downloads again.
Test-setup traps found: a set goes to S3 only above 200 buttons (`board_downstream_button_set.rb:47`), so the first
trees (85 buttons) never touched S3 and the count test passed vacuously; and `spec_helper.rb:142` sets
`REMOTE_EXTRA_DATA` to nil in its own before hook, which runs after an `around` hook, so the variable is set in a
`before` hook inside the describe.
Wider run on the final code (16 files: bdbs, starter, provisioner, board, upstream_downstream, button_sets controller,
relinking, board_set_copier, progress, user, json_api button_set and board, signup_copies, extra_data, log_session,
boards controller): 1656 examples, 0 failures, 18 pending.

## Code review of T / F3a / F1b (39f96bd15, 2026-12-16): ship with conditions, no Critical/High

CONFIRMED by the reviewer: T on a 97-board 4-level tree costs about 0.15 s inside the sign-up job (7 board saves, 6
extra `:slow` jobs, 0 RemoteActions) and lists only the person's own boards; served JSON revision == set revision after
the open, after late `:slow` jobs, and after the +73 h re-tracks, in both orders; F3a keeps the revision on 8 create
paths; F1b's key field is the one `upload_remote_data` writes. Mutants: T_OFF, T_NOCLEAR, T_NORESCUE, T_LATE,
T_NOFLAG, T_NORESTORE, F3_OFF, F1_OFF each caught; F1_SHALLOW and F1_NOCHK survive and are equivalent today (only
top-level `depth` is mutated; a changed upload gets a new `/chksm…/` path, so the URL in the key changes).
Follow-ups (Low): (1) the clear-before-first-track lives only in T, so the six other library copies and T's rescued
failure path still list original boards at their first track (pre-existing on develop): move it into `update_for`'s
first track for untracked copies; (2) the per-call download cache is unbounded: measure on staging, cap if needed.
Conditions: CI green on the pushed head; a staging check with the real 94-board starter (sign-up job time, worker memory,
S3 downloads at the first open, served revision == set revision).
Merged develop 175e072af (clean); starter + bdbs + provisioner + user specs: 638 examples, 0 failures.

## 2026-12-16: /pr-preflight

- P1: every identifier and test name in the PR body found at HEAD. `board.rb:1292` (a develop line number) corrected to `board.rb:1319` at HEAD; confirmed that `board_downstream_button_set` calls `assert_extra_data` (`board.rb:250`), so the existence check downloads the whole set. `extra_data.rb:253-255` is correct.
- P2 to P4: not applicable (no auth, access, compliance or register paths).
- P5: status block, Not covered and Author-Model present. P6: no UI flow; the staging check is listed in the body.
- `git diff --check`: removed a trailing blank line at the end of two spec files (whitespace only).

## 2026-12-16: adversarial review of the pushed head 5d59fb262

Verdict: ship with conditions; two Low findings, both verified at file:line and fixed here.
- The per-call keys `BUILT_IN_CALL` and `DOWNLOADS_IN_CALL` were not registered in `Worker.clear_request_thread_caches`, which `lib/worker.rb` names the single clear site for request/job `Thread.current` state. Added them. Red first: new `worker_spec.rb` example failed (`got: {1 => "rev"}`); green after. Its red run also showed the leak in practice: the left-over key made the next example's `update_for` a nested call.
- No test covered the scope being cleared when a build raises. New example in `board_downstream_button_set_spec.rb`; mutant (the `ensure` replaced by a clear on normal return only) caught it (`got: {}`), file restored byte-for-byte.
- Run: worker, button-set, starter and application-controller specs, 197 examples, 0 failures, 2 pending (existing).
- Not changed: the reviewer's other notes (clear-before-first-track only in `track_liked_copy`; no cap on the per-call download cache) are already follow-ups in the PR body.

## 2026-12-16: necessity review of ac2a6afaf, and Traci's decisions

Necessity review (mutant runs, production storage, 40- and 97-board trees): ship with conditions. Reproduced myself at 97 boards, queued jobs first: HEAD job 3.61 s, no set at job end, first open 5.61 s (1 build); design R (track, then develop's plain like; parts 2 and 5 removed) job 4.26 s with the set built, first open 0.23 s, late :slow jobs 10.92 s with 2 extra root builds and 99 GETs (19 MB). Both keep the set matching through the 73 h re-track and move 0 revisions.
Traci 2026-12-16: keep the current design; add T509; add follow-ups 1 to 5 to this PR (5 only once confirmed real).

## 2026-12-16: follow-ups brought into this PR, plan (before any code)

**Item 5 confirmed real** (probe `scratchpad/p8item5/probe_log_loss_spec.rb`, production storage, fake S3): a LogSession stored in S3 (8 events), then `process_params` appending one event while every GET fails (empty body), then save + `detach_extra_data(true)`: the stored log holds `["new"]` only with the job stash removed, and loses `word1` with the stash kept (the new event takes id 1 because `ids` is read at `log_session.rb:1924` before `assert_extra_data` at `:1927`; the stash merge at `:42` skips the stashed event 1).

Plan, one change each, red test first, mutant after:
1. **Tracking hashes only the boards the root reaches** (`upstream_downstream.rb:115`: `boards_with_children.each` -> `relevant_boards.each`; `relevant_boards` is computed at `:92-106` and never read today). Covers every copy shape incl. a track before relinking finishes; makes `track_liked_copy`'s clear redundant (keep it: harmless, and it removes inherited ids from the stored list, which the walk's cache load reads). Red: a 4-level `copy_for` + `copy_board_links_for` copy (not liked) lists only the person's boards after its first track, and its revision is stable across a second track. Run `upstream_downstream_spec.rb` in full. Risk to check: `find_all_by_global_id` returning a `-sub` id key that differs from the child id.
2. **A child's queued job rebuilds the root only if the child BOARD changed after the root set was built** (`board_downstream_button_set.rb:555`: `bs.updated_at <= set.updated_at` -> `<= board.updated_at`). Red: root built, child job inside the 5 s window does 0 root builds (1 today). Guard: a real label edit on the child after the root build still rebuilds the root with the new label. Keep `:1888-1906` green.
3. **Cap the per-call download cache** (LRU, K = 4): on a hit, re-insert the key; on insert, drop the oldest while over K. Red: K+1 distinct sets in one call keep at most K. Guard: the root re-read across other sets is still 1 GET; "downloads during one build" stays green.
4. **The save-time existence check does not download** (`board.rb:1319`): extract the three lookup branches of `board_downstream_button_set` into one private finder; `board_downstream_button_set` = finder + `assert_extra_data` (unchanged); new `board_downstream_button_set_record` = finder only, used at `:1319`. Red: saving a board whose set is in S3 makes 0 GETs for that set's path.
5. **A failed extra-data download is never saved over the stored copy, and is logged** (`extra_data.rb:241-257`): retry once (10 s); if still not an Array/Hash, log a warning (record id, code, timed_out) and set `@extra_data_load_failed`. Guard the write paths: `LogSession#process_params` and `check_for_merger` raise when the flag is set (jobs; the stash stays, so nothing is lost); `BoardDownstreamButtonSet#generate_defaults` keeps its counts and id lists, and `generate_for` returns `{success: false}` instead of uploading `[]`. Readers keep today's empty fallback. Also read `ids` after `assert_extra_data` (`log_session.rb:1924`). Judge success by the decoded value, not `req.success?` (spec stubs carry no code). Red: the probe above as a spec (stored events kept), plus a button-set `generate_for` red test (button_count unchanged, nothing uploaded).
6. **T509: a set's first tracking inside `update_for` defers builds** (`board_downstream_button_set.rb:509` under `bulk_copy_in_progress`, previous value restored). Extract one helper shared with `track_liked_copy` (`User#track_liked_copy` sets the same flag). Red: a non-liked library copy's first open builds the root once (reviewer: 20.9 s, 40 builds -> 0.5 s, 1 build).
7. **Review leftovers:** a starter test that fails when part 1 is removed (no `Board.transaction` wrapper; `:105` passes with part 1 removed); the PR states part 4 adds one UPDATE to every board creation.

## 2026-12-16: plan review (64b6e7275): ship with conditions; plan changed

Verified myself before changing the plan:
- CONFIRMED High (reviewer's probe + `upstream_downstream.rb:100`): item 1 as a plain loop swap stores nil for every id the walk never loaded (a link to a deleted board, the visit cap at `:64`), and step 2's `+= children` raises `TypeError`. Change: skip nil children, and follow a replaced shallow-clone id to the id it loaded as (`global_id.rb:124-128`). New red tests: a set with a link to a deleted board still tracks; a replaced sub id keeps its subtree.
- CONFIRMED (item 5): nothing retries a failed job (BoyBand `on_failure_retry` is an empty TODO; `Worker.requeue_failed` has no callers); Rack::Timeout is 16 s, so a 10 s retry in requests is unsafe. Change: retry the download once with the same 3 s timeout. A failed append raises before anything is saved; `process_delayed_follow_on` catches it, keeps its params stash (the job's input, kept until success, `log_session.rb:1497`/`:1568`) and schedules a bounded retry through `RemoteAction` (`act_at` 10 min, at most 6 tries, count in the stash). `check_for_merger` skips merging when either log failed to load, instead of raising after the append saved (no double append). A later successful load clears the flag.
- Item 2: red test uses the fresh-copy shape (child with no `full_set_revision`) and a grandchild; comment the reliance on the board object from the job start.
- Item 6: guard test, queued jobs run 60 s late leave pointer sets or no set, never a stale non-empty set.
- Items 3, 4, 5: every red test runs with `REMOTE_EXTRA_DATA` and the fake S3 and is shown failing at HEAD. Item 3's LRU touches the key on the hit path too.

## 2026-12-16: follow-ups built (dc106f88b, 9065ffbe7, this commit)

Each red first, then green; mutants: LRU touch removed, item 2 old comparison, item 1 nil guard removed, generate_for guard removed (each caught); T509 and items 3/4 red runs.
- Item 2 is partial: a direct child's queued job no longer rebuilds the root's set; a grandchild's job inside the 5 s window still can (the child's first tracking touches every board below it, `touch_downstreams`, so updated_at is not a clean change signal). The realistic probe (40 boards, both orders) shows 0 root rebuilds from the queued jobs. Comparison uses the board's updated_at read before its own tracking save.
- Item 7: no new part-1 test; the necessity review found `user_starter_board_spec.rb` :141 and :234 already fail when part 1 is removed.
- Wider run (14 files): 1512 examples, 2 failures, both tests added on this branch; Traci approved both changes 2026-12-16: (1) "builds the root's set once ... every other board's set points to it": T509 defers the sub-boards' pointer sets to the queued jobs, so the test now checks them after the queued jobs (other assertions unchanged); (2) "never reuses a failed download within the call": the fake fails both of the first read's tries (the new retry), so the GET count is 3 instead of 2; other assertions unchanged. Button-set spec after: 93 examples, 0 failures.

## 2026-12-16: code review of b7bbe3f54 (ship with conditions, no Critical/High) and item 2 completed

Review findings verified and handled:
- Medium: the merge guards and the retry cap had no test. Added (143f70ccd). Mutants: merger guard removed -> "skips a merger" red; cap -> "after six" red. The log-side guard's mutant passes: without it nothing is lost today, because events to move are picked by the user id of the log's own events (none after a failed download). Kept as a safety net; its test checks the outcome only (comment says so).
- Low: "10 minutes" is really the next hourly RemoteAction batch (10 to 70 min, usually after the session's 1-hour window, so the events start a new session). Comment corrected.
- Note: reading new event ids after the download does not fix duplicate ids (generate_defaults already renumbers them); not claimed as a fix.
- Lows left as follow-up drafts: an id loaded under another id starts the walk even if unreachable (not a regression); generate_for's failure is not healed by a scheduled rebuild.
Item 2 completed (Traci: record stamps): timestamps cannot tell a touch from a change on a fresh copy (touch_downstreams moves updated_at; part 4 leaves the saved revision list one entry behind, so the first plain save appends an entry with the same hash). The full build now records `data['board_revisions']` (board id -> current_revision); `changed_since_built?` rebuilds a parent's set only if the board's revision differs (sets built before fall back to the time comparison). Red: grandchild case 1 -> 0; mutants: ignore the record -> grandchild red; always unchanged -> edit test red. Not exposed by JsonApi::ButtonSet.
Wider run (15 files): 1520 examples, 0 failures, 17 pending.
- Stamp-fix review (f6a11d637): ship with conditions, no Critical/High. Added: an original (not copied) root rebuilt from an edited grandchild's job (the source_id path; mutant turning it off caught) and the fallback for sets built before the record (no change: 0 builds; edit: 1; mutant "always unchanged" caught). Accepted gap, noted in the code: a locale-only change or key rename no longer rebuilds the parent's set from this check (old keys still resolve). Record size about 47 bytes per board (about 23 KB at 500 boards), in the DB row.

## 2026-12-16: full review of #1573 at 386c0cd3d: ship with conditions, no Critical/High

- Medium, CONFIRMED by rerunning the reviewer's probe: when the first open comes before the copy's queued jobs and those run more than 5 s late, each job created the sub-board's set and then exited at the stamp guard, leaving it empty (liked starter 9 of 9; not-liked copy 3 of 9; develop's first open made them inline). Fix 02934e93b: the guard skips only a set that was BUILT since the job was queued (has a full_set_revision). Red: "gives every sub-board a set pointing to the root's ..." (nil source ids before); probe after: 9 of 9 pointers in every case. Cost (probe, 40 boards, queued jobs late): background 15 to 16 s and 40 GETs (3 MB) instead of 2 s and 0, no root rebuild. A no-download variant was tried and dropped: saving a pointer set runs generate_defaults, which reads the root's buttons from this board to compute its own counts and lists (one GET per sub-board); the Step 1 reads it removed were already deduplicated by the per-call cache, so it saved nothing. Traci 2026-12-16: fill, accept the cost.
- Low: no test pinned "no rebuild" for an original (not copied) set's grandchild; added; mutant (source path always rebuilds) caught.
- Guard review (02934e93b): ship with conditions, no Critical/High. Medium (PLAUSIBLE, needs 2+ workers): a set another job created and is still building (no revision yet) would be built again. Narrowed: the exemption is only for a set this job just created (`previously_new_record?`); red: "still skips a set another job created after this job was queued" (1 build before, 0 after). Low: the grandchild test never reached the guard (stamp = now); it now also runs the jobs with a stamp 60 s old. Low: a sub-board's set with no revision is built by generate_for when first read, so the effect is an extra build at first open, not missing buttons; PR wording matches. Button-set + starter specs 112 examples, 0 failures; probe 9 of 9 pointer sets in every case.
- /review-pr (f3d1596b1): approve with comments, posted on the PR. Medium: two download tries doubled a failed read's wait in web requests (3 s to 6 s). Fixed (Traci 2026-12-16): only background jobs try twice (`Worker.current_speed` is set only while a job runs, BoyBand perform_at); a request tries once, as on develop. Tests: "twice in a background job" (current_speed stubbed) and "once in a web request"; mutants tries=2 and tries=1 each caught. "never reuses a failed download within the call" runs outside a job, so it is back to its original form (one failed response, 2 downloads).

## 2026-12-17: final full review of #1573 at 20175c77c: ship with conditions, no Critical/High; part 11 dropped

- Medium, CONFIRMED by rerunning the reviewer's probe: part 11 (late queued jobs fill sub-board sets) costs one top-set download per board for every library copy made at sign-up, opened or not (26 boards, nobody opening: 26 to 31 GETs, about 2 MB, 8 to 9 s; bytes grow with the square of the board count; 7 copies per sign-up). Find a Button always loads the ROOT board's set (`app/frontend/app/components/find-button.js:135`), so sub-board sets are not on the load or Find a Button path. Usual practice for derived data that may never be read: build it on demand (generate_for already builds a missing set when requested). Traci 2026-12-17: drop part 11. Reverted the guard to develop's; removed the two part 11 tests (Traci approved); kept the original-board no-rebuild test and the grandchild test's late stamps.
- Low: `Worker.current_speed` stays set after a job that raises (BoyBand clears it only on success); production forks per job, so requests see nil, but the "one try in a web request" test depended on spec order. The test now sets the request case itself (current_speed stubbed to nil).
- Low: part 1's evidence in the PR now cites the starter test that fails when part 1 is removed ("leaves the liked copy tracked ..."); track_liked_copy's clear of downstream_board_ids is described as an optimisation (part 6 makes it unnecessary for correctness).
- Run: button-set, starter, log session, extra data, worker, upstream/downstream specs: 418 examples, 0 failures, 8 pending.

## 2026-12-17: intent-versus-outcome review (b40d17200): ship with conditions; parts 1 and 3 dropped

- Medium, reproduced at 94 boards: with the deferred first tracking (now part 1) in, the like-without-build and the like's own tracking change no measured outcome; without them the like builds the set once inside the job (about 4 s), the set is ready when the job ends, and the first open is 0.21 to 0.23 s in every order (was 0.67 s open-first and 5.46 s jobs-first). Traci 2026-12-17: drop them; keep the per-call memory as a backstop. user.rb is back to develop's; starter tests for the dropped parts removed or rewritten with her OK ("builds no button set inside the copy job", "leaves the copy's button set to the queued job ...", "tracks an already-liked copy that was left untracked ..." removed; "leaves the liked copy tracked ..." keeps its outcome checks without the no-update_for line).
- A replacement test ("builds the copy's set once inside the copy job") could not work: in the spec harness the like saves while the copy's bulk-copy flag is on, so it queues its build instead of building inline (the old part-1 test passed with part 1 removed for the same reason). Removed before commit; the in-job build is measured by the realistic probe (scratch/intentreview/flow_spec.rb).
- Description: parts renumbered (8); the deferral credited as the P8 fix; the per-call memory described as a backstop; the sub-board "as on develop" sentence and the job-order claims corrected.
- Wider run: 1522 examples, 1 failure (that test), 17 pending; button-set + starter after removal: 107 examples, 0 failures.

## 2026-12-17: CORRECTION to the entry above, and stop (Rule #0.13)

The entry above is wrong in two places (found by the review of ab7da1a3a, verified with `git show --stat ab7da1a3a`):
1. ab7da1a3a does NOT restore app/models/user.rb: the uncommitted restore was overwritten by `intentreview/mutate.py restore` (it copies its saved HEAD backup of every file it mutates back over the file), run after the restore. HEAD still has like_without_set_build and track_liked_copy.
2. The "builds the copy's set once inside the copy job" test failed because user.rb was not restored, not because the spec harness cannot observe the like's build. The reviewer's probe with develop's like shows the bulk-copy flag is nil at like time and the copy is tracked inline. That test was removed for a wrong reason.
Two self-inflicted errors close together: stopped here. Nothing pushed; the PR is still at b40d17200.

Remaining, in order (not done):
1. Restore app/models/user.rb to the merge base (175e072af) and confirm `git diff 175e072af HEAD -- app/models/user.rb` is empty. Never run a scratch mutate.py restore after an intended edit again.
2. Re-add the "builds the copy's set once inside the copy job, not once per board" test (no transaction wrapper first; the reviewer's probe says the like runs outside the copier's flag) and show it passing; falsify it with part 1 (the deferral) removed.
3. Fix the spec comment above "leaves the liked copy tracked ..." if needed, and the PR draft's evidence row (it says the harness cannot observe the like's build).
4. Re-run starter + button-set specs, then the wider set; then the short review of the final change; then ask Traci before pushing.
Accepted Low from the review: a retry on an already-liked copy whose job died before the build does nothing itself; the queued :slow update_for or the first open builds it later.

## 2026-12-17: remaining steps done (plan reviewed first: proceed with changes, all adopted)

1. user.rb restored from 175e072af (02a5de060): diff to the merge base and to develop empty; no references to the removed methods.
2. "builds the copy's set once inside the copy job, not once per board": red before the restore (line 120, builds[copy.id] 0), green after. Mutants (restored with git checkout, git status checked before and after): deferral alone removed: survives (the per-call memory keeps the build to 1); deferral + per-call memory removed: caught on the builds line (expected 1, got 2); develop's whole board_downstream_button_set.rb: fails in setup (not counted). So the test proves "once" for the deferral and the per-call memory together.
3. Two tests no longer tested their claim (the plan review's Medium, verified): the liked first open made 0 set builds (the "1" was generate_for's per-user list), and the download-count test passed with the cache off (the set is built in the job). Rewritten with Traci's approval (2ad69bad9): liked first open asserts 0 set builds (fails with the old like: 1); downloads measured on the rebuild after a sub-board edit (1 with the cache, 4 without; fails with the cache off).
4. Stale spec comments corrected (9f36751c6); PR draft evidence and design note corrected.
Runs: button-set + starter 108 examples, 0 failures; wider 15 files 1522 examples, 0 failures, 17 pending.
- Final-change review (5634a9061): ship with conditions, no Critical/High; probe confirmed the mutant table (current 1 build / 1 call; deferral removed 1 / 4; per-call memory removed 1 / 1; both removed 2 / 4; old like 0 / 0). Lows fixed: the new test also asserts one update_for call during the copy (deferral alone removed: 4, caught); PR part 2 and the rollback line agree (with the deferral off the top set is still built once, each sub-board's own build returns, about 13 s at 94 boards); the download row states the measured edit-rebuild numbers (1 vs 4).
- Correction (my error): the "about 13 s at 94 boards" figure I put in the PR draft for the deferral being off came from the intent review's 40-board run of a different mix (old like + no deferral), not verified. Measured on the current code at 94 boards (intentreview/flow_spec.rb, TREE=3,6,4,8, open_first): current 2.19 s, 1 update_for call, 1 root build; deferral removed 20.53 s, 95 calls, 1 root build. PR draft now says about 20 s.
- Numbers review (8a8a91752): no code change needed; test change sound and order-stable. Description corrected: the rollback line now uses the real switch (ASYNC_BUTTONSET_DURING_BULK_COPY=false: about 26 s at 94 boards, top set built twice, set can list library boards as on develop); the "about 20 s" figure is labelled as the deferral stubbed out; review history states the plan review's High (fixed in the plan); part 6's row narrowed (the top board's own queued jobs can still rebuild it within 5 s: twice in a probe, 5 times on develop); sign-up time "2 to 4 s"; the unsourced "157 GETs" replaced by the logged 26-board 101 to 2; unsourced "up to 5.5 s" dropped; sub-board sets: from the queued jobs, or on first request when the first open precedes late jobs; manual-check bar "under 60 s".
