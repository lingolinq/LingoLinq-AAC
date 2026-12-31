# CI: third Ember shard, RSpec guards once, fresh RSpec timings

Branch `traci/perf/ember-third-shard` (develop 67f2262e7). PR #1727. First CI run: 10.3 min in total, slowest job 9.8
(the medians before were about 14.7 and 12.1). One run, so not yet a median.

The sections from "Why" to "Verification plan" are the original proposal. What changed is in the next two sections.

## What was built (after the review of the approach)

The review found no Critical or High, 5 Medium and 2 Low. Adopted:

- **Guards stay in the RSpec jobs**, not in a separate `repo-guards` job: the four steps now run in shard 1 and in `rspec-full`
  only. The `rspec` gate requires every shard, so its inputs did not change. `ci-rspec-gate-test.sh` pins each step's condition,
  its place before RSpec, and no `continue-on-error`.
- **The old pool is cut at one point in run order.** `poolA` is every module the single pool ran before `persistence-sync`, so
  each keeps the pool modules it had before it. `poolB` is `persistence-sync`, the three after it, and 17 modules moved from main
  (8 slow Unit/Integration modules, 9 Acceptance modules).
- **Correction:** "Acceptance modules already run first in main" (Proposal 2) was wrong. Three of them ran at positions 78 to 84.
- **RSpec timings are averaged over ten CI runs**, not taken from one: the slowest slice goes from 400 s to 349 s of
  specs on average. The guards (63 s in run 52890017341) are extra and now all fall in shard 1, so from the committed averages the
  shards are about 370 / 335 / 280 s, and shard 1 is the slowest.
- **What the split stops detecting on PRs to develop:** a leak between pool A and pool B, and a leak in either direction between main
  and the 17 moved modules, which used to share a process with main. Both now show only in `ember-full-serial` (PRs to staging).

## An order dependency the move exposed

First local run: `Integration | Visual Scenes launch: sidebar Help speaks literally...` failed in main, and only there.

- CONFIRMED order, not load: alone it passed on the old and the new build. Replaying main up to that test, the new build failed
  2 of 2 and the old one, run at the same time, passed.
- CONFIRMED cause, by logging the shared modal state after every test on both builds: `focus-words Article 50 gate speak mode`
  ("gates on the authenticated supporter...") ended when the notice opened. The acknowledged gate then re-opened focus-words
  (`app/frontend/app/components/focus-words.js:326`) after the test's `modal.open` stub was restored, so the real dialog opened.
  `modal._component_based_template` stayed set, `modal.is_open()` stayed true, and `open_visual_scene` refused to launch.
- Main used to hide it: `Integration | batch-recording attaches a board recording`, now in pool B, resets that flag.
- Fix: the leaking test waits for the re-open while its stub is in place, and checks it. No existing assertion changed. With it,
  the flag is never set at any point up to the Visual Scenes test.
- PR #1698 (open) had already found this flag in a survey and predicted that a change of module order would expose it. It clears the
  dialog state around every test, for the whole suite. The two fixes share no file and can both land; whichever merges second needs a
  CI run on top of the other.
- Alternative not taken: return batch-recording to main. That keeps the leak and the hidden dependency.

## Why

Measured from the last 60 successful `ci.yml` runs (to 2026-12-31 03:15 UTC): `ember-shard-main` was the last job in 31 of
32 PR runs. Medians: main 12.1 min (12.3 to 13.6 in the ten latest), pool 9.5, rspec-shard-3 9.1, rspec-shard-2 6.6,
rspec-shard-1 6.1. In run 52890017341 main ran 4,425 tests in 704 s and pool 2,357 in 494 s.

## Facts

- CONFIRMED: `ember-shard` matrix is `pool` (`pool=include`) and `main` (`pool=exclude`), `.github/workflows/ci.yml:476-492`;
  the query is read once, `tests/helpers/apply-parallel-pool.js:13` via `poolSelection`, before any test module registers
  (`tests/test-helper.js:9`). Values it can hold: absent (whole suite), `include`, `exclude`, anything else throws.
- CONFIRMED: `ember-shard-coverage` names the two shard jobs in a loop and on the compare command line (`ci.yml:618,631`).
  `scripts/ci-shard-compare.py --coverage` takes any number of logs and fails when selections do not add up to the
  registered total or a test ran in two shards. A shard left out of the loop therefore fails it.
- CONFIRMED: `build-and-test` reads `needs.ember-shard.result`, the whole matrix, so a third entry is required with no change.
- CONFIRMED: `scripts/frontend-scope-classifier.test.py`, `ci-retry-gate-test.sh` and `ci-ember-run-blocks-test.sh` pin jobs by
  the id `ember-shard`, not by matrix entry names.
- CONFIRMED: required checks (branch protection API): `rspec` and `build-and-test` on develop, staging and main; `rspec-full` and
  `ember-full-serial` also on staging. No shard name is required.
- CONFIRMED: four guard steps (`ci.yml:172-195`) run in every RSpec job, about 70 s each time. The scripts need bash, git,
  python3 and Ruby's standard library; no database, Redis, ImageMagick or secret.
- CONFIRMED: `scripts/rspec-timings.json` dates from 2026-11-29 and lacks 56 of 380 spec files (10% of run time).
  Timings only move cut points; every file is assigned whatever its weight (`scripts/rspec-shard.rb` `split`).
- ASSUMED until the runs below: each module moved out of main passes without main's earlier tests, and main passes without them;
  each pool half passes without the other; RSpec passes at the new cut points.

## Proposal

1. **Ember: split the pool list in two.** `parallel-pool.js` exports `poolA` and `poolB`; the default export stays their
   concatenation. `?pool=a` and `?pool=b` select one list; `include` (both) and `exclude` (neither) keep their meaning.
   Matrix: `pool-a`, `pool-b`, `main`. The coverage loop and command line name all three. New modules still default to main.
2. **Move modules out of main:** the slowest standalone `Unit |` / `Integration |` modules whose time is their own (spread over
   their tests, not one test waiting out leftovers), and the `Acceptance |` modules except `smoke`. Acceptance modules already
   run first in main, so they have no earlier tests to depend on. The legacy bare-named suites, the modules listed as
   order-dependent in the file header, and suspected inherited waits stay in main.
   Target about 460 s main and 370 s per pool half.
3. **RSpec guards once:** move the four guard steps unchanged into a job `repo-guards` (runs on every event). `rspec` needs
   it, and `scripts/ci-rspec-gate.sh` requires its result to be `success` in both modes. The gate test gains the new input:
   every existing case kept, with guards passing, plus failure, cancelled, skipped and empty each failing.
4. **RSpec timings:** regenerate the file with `scripts/rspec-shard.rb timings` from a recent CI run's shard artifacts.

## Alternatives

- Two-shard rebalance only: smaller, but main and pool both land near 11.2 min and main keeps growing.
- Contiguous time-cut slices for Ember, as RSpec does: every later slice would lose the earlier tests that some legacy suites
  depend on, so it needs a full isolation pass first. Rejected for now.
- ember-exam or similar: a new dependency and an unproven partition of every module. Rejected.
- A fourth RSpec shard: not needed once the guards move; Ember main would still finish last.

## Risks

- A moved module depends on main's order, or a main test depends on a moved module.
- A pool half exposes a dependency hidden by the other half.
- New RSpec cut points expose a file that relied on earlier files in its shard.
- A guard failure no longer fails `rspec-full` by itself; it must fail `rspec` instead (required wherever `rspec-full` is).
- Local runs do not reproduce runner speed: only CI proves the time saving.

## Verification plan

- Red first: pool filter tests (a, b, exclude partition every test exactly once) and gate cases, before the change.
- Mutations: a module listed in both halves; a shard dropped from the coverage loop; `GUARDS` ignored by the gate.
- All three Ember shards, timing-strict, full order, from one build; then `ci-shard-compare.py --coverage` on the logs.
- The three RSpec slices at the new cut points, plus `rspec-shard.rb check`.
- The script tests that `codex-review-tests` runs, and both lint gates.

## Results (local, 2026-12-31, on develop 67f2262e7)

- Ember, three shards at once from one build, timing-strict: pool-a 2,066 tests, pool-b 482, main 4,308, 0 failed.
  `ci-shard-compare.py --coverage`: all 6,856 registered tests ran exactly once.
- RSpec, three slices at the new cut points, each with its own database and Redis: 3,944, 3,818 and 2,834 examples. Slices 2 and 3
  passed. Slice 1 had 10 failures in `deploy_cloudrun_migrate_env_spec.rb` and `deploy_cloudrun_scheduler_env_spec.rb`, all
  `jq: command not found`: this machine has no `jq`. With `jq` on the PATH both files pass (33 examples). Slice 1 was not re-run whole.
- Lint: `lint:js:ci` new=0, `lint:hbs` clean. Build folders left under `app/frontend` make the JS gate overflow its buffer
  (ENOBUFS), because `dist-test*` is not in `.eslintignore`: build outside the tree or move them first.
- Broken on purpose, each caught: a guard step's condition removed, pointed at a shard that does not exist, given
  `continue-on-error` or `|| true`, or the step deleted (`ci-rspec-gate-test.sh`); one module listed in both halves (the pool list
  test); a test run by two shards, and a shard missing from the comparison (`ci-shard-compare.py`).
- Red first: the guard check and two of the three new filter tests failed before the change. The third (an undefined half is
  refused) already passed, so it is a guard and not red-first evidence.

## Whole suite in one process, before merge

Traci asked for the full run before merging, to show any leak the shards hide. `ember test --query timingStrict=1`, no `pool`, as
`ember-full-serial` runs it, on this branch merged with develop 23e8a4f16. 4 tests failed. Neither cause comes from this PR: in both,
the leaking test and its victim were already in different shards with the two-shard split, so PRs to develop could not show them and
the next PR to staging would have.

- `index session resume: a resumed page that redirects (Basic)`: `RegisterController` ("waits for a start code's home board copy...")
  left `ll_pending_beta_welcome` in sessionStorage, and `routes/index.js` `afterModel` then goes to the welcome page once. CONFIRMED:
  the same two modules fail the same way on a build of untouched develop 348d14ee1. Fix: that module now clears the marker after each test.
- `word suggestions while the word list is slow`, 3 tests: `User auto_sync` set `capabilities.installed_app = true` and never put it
  back, so the word list was asked for from the app's bundled copy first. CONFIRMED: the requested URL was `ngrams.arpa.json`, and the
  stretch from `Integration | Component | Private transfer` to `User` followed by this module reproduced all three. Fix: `stub`, which is restored.

With the fixes, both stretches pass, and so does the whole suite in one process: 6,856 tests, 0 failed, 20 min. No assertion changed.

## Left

- CI on the final commit: about five clean runs, no failure re-run away. The first run, on 9166f6a97 before these two fixes, was green in
  10.3 min: main 9.8, rspec-shard-1 8.6, pool-b 8.1, pool-a 6.9.

## Review of the diff (2026-12-31, at 43b575106)

No Critical or High. One Medium (the detection loss was understated) and two Low (the RSpec figure left out the guards; #1698 was not
mentioned), all corrected above.
