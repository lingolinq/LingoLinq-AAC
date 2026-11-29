# Shard the RSpec CI job (target: under 10 minutes)

Branch `traci/chore/ci-shard-rspec`. Goal: the required `rspec` check finishes in under 10 minutes
on PRs to develop, and the full, unsplit backend and Ember suites still run on PRs to staging
(Traci, 2026-11-29).

## Baseline (CONFIRMED, last 8 green CI runs on develop, 2026-11-29)

| Job | Wall | Test step | Setup |
|---|---|---|---|
| `rspec` | 9.2 to 15.6 min | 7.5 to 13.5 min (9,267 examples, 51 pending) | about 1.7 min |
| `ember-shard-main` | about 20.5 min | 19.2 min (3,292 tests) | about 1.1 min |
| `ember-shard-pool` | about 9 min | 7.9 min (1,817 tests) | about 1.1 min |

RSpec varies 1.8x between runners on near-identical code, so a single process cannot hold 10
minutes reliably. Runs: 46310131587, 46297657665, 46290741640, 46289000828, 46234993554,
46231724165, 46219227412, 46183271560.

## Learnings consulted

- LEARNINGS.md "Tests and CI": Redis `sizeof/<queue>` cache flake (keys cleared per example,
  `spec/spec_helper.rb`); clock-read flakes.
- `2026-10-07_rspec-speed.md`: the test DB is shared between local parallel runs (spurious
  `User.create` failures beside a full run). Does not apply to CI shards: each shard is its own
  runner with its own Postgres and Redis service containers.

## Design

- `rspec-plan` decides the mode: `shards` (3) only for `pull_request` with base `develop`;
  `full` for everything else, so PRs to staging and main and every push to develop, staging and
  main run `bundle exec rspec` whole, unchanged. Develop therefore still gets a full run after
  every merge. The Ember full run on staging already exists (`ember-full-serial`, required on
  staging).
- A shard is a contiguous slice of the full run's file order. CONFIRMED rspec-core 3.13.6 sorts
  discovered files by expanded path (`Configuration#get_matching_files`) and keeps explicit file
  arguments in the order given (`get_files_to_run` ... `uniq`), so each shard loads its files in
  exactly the order the full run does. `scripts/rspec-shard.rb list` equals the 326 tracked
  `*_spec.rb` files in the same order (checked with `diff`).
- Cut points come from `scripts/rspec-timings.json` (seconds per file); an unknown file counts as
  the median. Stale timings can make shards uneven, never incomplete.
- `rspec-coverage` checks the shards' file lists concatenate to the full list exactly (missing,
  extra, duplicated or reordered all fail), that each shard only ran examples from its own files
  (by the example `id`, which names the top-level file even for shared examples), and no failure
  or load error. The required check keeps its name: `rspec` is now the gate job (`always()`), like
  `build-and-test`.

## Adversarial review (2026-11-29, adversary agent on 80e951c7b): 6 findings, no Critical/High

1. Medium, retarget gap: a develop PR retargeted to staging/main starts no new run (`edited` is not a
   default pull_request type), so the sharded green `rspec` carries over. Same gap exists today for
   `ember-full-serial` (PR #1402: skipped). Proposed fix is a branch-protection change (require
   `rspec-full` on staging and main): owner decision, not made in this branch.
2. Medium, FIXED: `check` proved files were assigned, not run; an `exit 0` inside an example ends
   RSpec green. Now every given file must report examples, except `NO_EXAMPLES`
   (`spec/features/jasmine_spec.rb`, fully commented out). Round 2 found the remaining case (an
   `exit` inside the LAST file of a shard leaves its example with an empty status); closed by the
   unfinished-example check below.
3. Medium, FIXED: no CLI tests, hand-copied pattern. The file list now comes from rspec-core
   (`ConfigurationOptions` + `files_to_run`, reads `.rspec`); default path set explicitly because
   rspec-core adds it only when the program is `rspec`. CONFIRMED same 326 files in the same order.
   CLI tests added; the reviewer's four surviving mutants (exit(0), shard % count, args[1], pattern)
   now each fail the tests, as does removing the silent-file check.
4. Low, shards vs full run: checked locally by running each shard alone (below). No alert on a red
   develop `rspec-full` yet: follow-up.
5. Low, FIXED: stale comment above `ember-full-serial`; this log.
6. Low, FIXED: the uploaded shard JSON is slimmed to counts, ids, statuses and run times (`slim`).

Own errors this stretch (Rule 13 watch): two attempts at the rspec-core file list returned 0 files
(default path is only added when `$0` is `rspec`); read the source before the third.

## Status

See "CI evidence" at the end; the earlier status lines here were superseded.

## Local shard runs vs the full run (CONFIRMED, 2026-11-29)

Each shard run alone through the CI commands (select, rspec JSON, slim, check), same worktree and DB.

- Times: 156 s, 182 s, 169 s (full run 461 s). Example ids: the three shards together ran exactly
  the full run's 9,267 ids.
- No example failed only in a shard. The full local run had 60 failures (local environment: no
  built frontend assets; CI is green on develop); the shards had 42 of those 60 and nothing else.
- 18 examples failed in the full local run but passed in their shard (spanish_library_boards,
  system_board_sources, system_sidebar_boards, vocal_flair_keyboard_folder_relinker,
  board_downstream_button_set, board_spec, weekly_stats_summary): a local order dependency the
  other way round (they fail only after earlier files). Not investigated; CI's full run is green.
- `check` flagged shards 1 and 2 for those local failures, as it should.

## Senior-dev review (/review-pr, fresh subagent on the pre-flighted diff only)

REVIEWED=PR lingolinq/LingoLinq-AAC#1406 at 028a8fe7530474b8529818ae0ff556976a592302
Verdict: Approve with comments. No Critical or High.

- M1 retarget gap: already open (above); in the PR body under "Not covered".
- M2 order leaks show up only after merge: by design; the shards prove coverage, not equivalence to
  the full run. The push run on develop is the full run. GitHub notifies the person who triggered a
  failed workflow run (the merger); a dedicated alert is a follow-up.
- M3 `.rspec` might `--require spec_helper` in the DB-less coverage job: NOT APPLICABLE. CONFIRMED
  `.rspec` is `--color` and `--order defined` only.
- M4 FIXED: the gate decision moved to `scripts/ci-rspec-gate.sh`, pinned by
  `scripts/tests/ci-rspec-gate-test.sh` (run in `codex-review-tests`, required on every branch).
  Mutants (coverage requirement dropped; unknown mode passing) each fail 4 cases.
- L1 FIXED: a slice left empty by one dominant file falls back to an even split by file count; two
  tests; the real 3-way split is unchanged.
- L2 FIXED: a test fails if a NO_EXAMPLES file defines a group or example on an uncommented line;
  the header names adding one as a Rule 14 change.
- L3 FIXED: timeouts on rspec-plan (5), rspec-coverage (15), rspec (5).
- L4 runner minutes, L5 re-runs: accepted; the re-run is exercised by the red-run test below.

## CI evidence (PR #1406)

- Run 46319634589 at 028a8fe75: all green. rspec jobs 22:46:28 to 22:53:08 (6.7 min, was 9 to 16);
  shards 5.2, 4.9, 6.1 min; coverage "3 shards ran 326 of 326 spec files, 9267 examples".
- Red run 1, 46321080955 at 3a65e144f (2a1f79bc8 plus a failing spec in the last file): rspec-shard-3
  failure, rspec-coverage failure ("shard 3: 1 failure(s)"), rspec failure
  ("plan=success (mode=shards) rspec=failure coverage=failure"). Reverted in b7189d68a.
- Red run 2, 46321962498 at 66ca127cc (shard 1 drops its first file): all three shards success,
  rspec-coverage failure ("not run by any shard: spec/config/deploy_cloudrun_migrate_env_spec.rb"),
  rspec failure. Reverted in 3ac5704a3 (tree equal to 2a1f79bc8).
- No `rspec-full` check is reported in shard mode (gh pr checks on every run above).

## Round 2 adversarial review (on 80e951c7b..2a1f79bc8): 4 Low, no new hole

1. FIXED: `check` flags any example whose status is not passed, failed or pending (an example the
   run stopped inside). Real local shard output: statuses only passed 9,174, failed 42, pending 51,
   so no false alarm. Mutant (check removed) fails a test.
2. FIXED: the NO_EXAMPLES test now requires every non-blank line to be a comment (the keyword list
   missed `xdescribe`, `example_group`, `fit`).
3. FIXED: the slim test asserts the summary counts. Mutant (slim zeroes failure_count) fails it.
4. FIXED: this log. The gate's pass path on the final head: see the final run below.
