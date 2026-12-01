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
