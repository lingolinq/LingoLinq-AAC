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

## Status

- Script and 16 unit tests: passing locally.
- Timings: from a local full run (in progress).
- Not yet run in CI. Order-dependent failures (a spec that relied on an earlier file) can only
  show up in the shard run itself.
