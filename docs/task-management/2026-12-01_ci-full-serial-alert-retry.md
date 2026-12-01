# CI gaps after #1420: full-serial retarget, red-develop alert, retry call sites (2026-12-01)

Traci, 2026-12-01: one PR for three CI gaps left open after #1406 and #1420.

## 1. `ember-full-serial` retarget gap

- `ember-full-serial` is a required check on staging (branch protection, read 2026-12-01: rspec, build-and-test,
  audit-artifacts-integrity, secret-detection, codex-review-tests, data-bearing-paths/staging, ember-full-serial,
  rspec-full). The job runs only on PRs to staging; on a develop PR it exists and is SKIPPED, and a skipped required
  check passes. A develop PR retargeted to staging starts no new run (`edited` is not a default pull_request type), so
  its skipped `ember-full-serial` satisfies staging without the full suite ever running.
- #1406 closed the same gap for rspec by naming: `rspec-full` is a matrix name that exists only when the full run
  happens (task log 2026-11-29_ci-shard-rspec.md, adversarial finding 1), so after a retarget the required check is
  MISSING and the merge waits for a new run.
- Plan: give the job a name that is `ember-full-serial` only where it applies (PRs to staging), and a different name
  elsewhere; docs-only staging PRs keep today's behaviour (skipped under the required name). To be checked in a trial
  PR: that GitHub shows a skipped job under its evaluated `name:`.

## 2. No alert when develop's post-merge `rspec-full` fails

- Today only GitHub's default notification to the run's actor exists. Traci chose (2026-12-01): open a GitHub issue
  when develop goes red, comment on it for later red runs.

## 3. `retryMessage` call sites untested

- The two call sites (test_wrap's onIdle and onHung, tests/helpers/jasmine.js) passed arguments no test checked. A
  self-test that forces a real retry was rejected in #1420 (a retry-path module in a shard that has none).
- Plan: move the retry loop with both call sites into `runWithRetries(opts)` (end of the file) and drive it with fakes.
  `.eslint-todo` rows for jasmine.js sit at 41, 53, 101, 110, 169, 178, 397, 425 (ember/no-runloop): the edit keeps
  every line count from 169 on and `emberRun(` at 178:7, so no row moves.

## Done (2026-12-01)

1. `ember-full-serial` gets `name: ${{ (github.event_name == 'pull_request' && github.base_ref == 'staging') &&
   'ember-full-serial' || 'ember-full-serial (staging PRs only)' }}`. Job keys are unchanged, so the scripts and tests
   that read the job by key (ci-retry-gate-test, ci-ember-run-blocks-test, frontend-scope-classifier.test.py) still
   pass. Still to see in CI: the skipped job's displayed name on a develop PR (this PR), and the required check going
   missing after a retarget to staging (trial PR, Traci's OK).
2. `develop-red-alert` job (needs rspec and build-and-test; push to develop and a failure only; contents: read and
   issues: write) runs scripts/ci-red-develop-alert.sh: one open issue labelled "ci: develop red", a comment for each
   later red push. scripts/tests/ci-red-develop-alert-test.sh: a fake gh records calls (nothing red; rspec red with no
   open issue; build-and-test red with one open; both red; cancelled or skipped is not red) plus a YAML check of the
   wiring and of the full-serial name. Mutants caught: always open a new issue; issues: write removed; the conditional
   name removed. Run in codex-review-tests; docs/PRE_COMMIT_CHECKLIST.md row updated.
3. `runWithRetries(opts)` at the end of tests/helpers/jasmine.js holds the retry loop and both [RETRY] call sites;
   test_wrap keeps the same line count (asserted for every .eslint-todo row line; eslint findings equal the rows).
   tests/unit/helpers/post-test-settle-test.js "jasmine retry loop": 6 tests with scripted attempts. One build per
   mutant: the two call sites' kinds swapped -> 5 red; the hung call site passing [] -> the hung-with-global-failure
   test red (added after noticing the hung cases all had empty results). The real retry path: persistence-sync,
   stashes, Button, utterance and the settle tests, 287 tests, 0 failed, 0 [RETRY].
Local note: this checkout's rbenv lacks Ruby 3.4.13 (.ruby-version), so the Ruby-based script tests were run with
RBENV_VERSION=3.4.4 locally; CI uses its own Ruby.
