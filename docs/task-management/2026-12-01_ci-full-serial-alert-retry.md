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

## Correction: GitHub does not evaluate a skipped job's name (trial PR #1452)

The first design (`name: ${{ (pull_request && base_ref == 'staging') && 'ember-full-serial' || '... (staging PRs
only)' }}`) assumed GitHub evaluates `name:` for a skipped job. It does not: on #1451/#1452 at 408ff5bfa the skipped
check was named with the raw expression text. The retarget case would still have blocked, but a docs-only staging PR
(the job skipped by the scope classifier) would also have lost the required name and been blocked: a regression.
#1451 was marked draft (Traci) until fixed.
Redesign: `ember-full-serial` is named `${{ 'ember-full-serial' }}` (evaluated to the required name only when it runs;
the skipped check shows `'ember-full-serial'` with quotes). A new `ember-full-serial-docs-only` job with the same name
runs only for docs-only staging PRs (`needs.ember-shard-scope.outputs.run == 'false'`), runs no tests and reports the
required check. scripts/frontend-scope-classifier.test.py pins the set of jobs that read the scope decision; Traci
approved adding the new job to it (a real change in which jobs read it). The alert test's YAML check pins both names,
the docs-only condition, the real job's `!= 'false'` condition and that the docs-only job runs no tests. Mutants
caught: the docs-only job removed; the real job given a plain name. All CI script tests pass.
Still to verify in CI (#1452): the skipped names on a develop PR; after a retarget to staging, no required check;
after a new run on staging, the real job running as `ember-full-serial`. The docs-only path cannot be exercised by a
trial (it needs a docs-only diff against staging); it rests on the YAML pins.

## Second correction, and a stop (Rule #0.13)

The redesign was also wrong: at 198212c93 (both PRs still on develop) the skipped checks were named exactly
`ember-full-serial`, so GitHub DID evaluate `${{ 'ember-full-serial' }}` for a skipped job, while it showed the first
design's expression (which referenced `github.event_name` and `github.base_ref`) as raw text. Observed so far:
- `${{ (github.event_name == ... && github.base_ref == 'staging') && 'ember-full-serial' || '...' }}`, skipped: raw text.
- `${{ 'ember-full-serial' }}`, skipped: `ember-full-serial`.
Not observed: what a RUNNING job's name evaluates to in either form (no staging-base run yet).
State of #1451 at 198212c93: the retarget gap is NOT closed (the skipped check satisfies the required name, as before);
docs-only staging PRs are unaffected. The alert and the retry-loop work are complete and tested.
Two wrong assumptions in a row about GitHub's naming of skipped jobs, so this item stops here for a decision rather
than a third guess. Options: (A) a name expression that references a context and is truthy when the job runs (e.g.
`${{ github.event_name && 'ember-full-serial' }}`), relying on the observed raw display for skipped jobs, verified on
trial #1452 (develop run, retarget, then a staging run); (B) leave the retarget gap to branch-protection process (it
is closed for rspec by naming; for Ember, a PR retargeted to staging would need a manual re-run) and ship the other two
items; (C) the rspec approach (a planned matrix whose job always runs, so its name is always evaluated), a larger
change that conflicts with pinned rules about the test step.

## Decision: option B (Traci, 2026-12-01)

The retarget gap is left out of this PR: the `ember-full-serial` naming change and the docs-only job are removed, and
`scripts/frontend-scope-classifier.test.py` is back to develop's version (the approved pinned-set change is no longer
needed). `.github/workflows/ci.yml` now differs from develop only by the develop-red-alert job and its test step. The
gap is listed under "Not covered" in the PR: a develop PR retargeted to staging keeps its skipped `ember-full-serial`,
which passes the required check; until it is fixed, a retargeted PR needs a new run (push a commit or re-run CI) before
merge. What the trials showed is above, for whoever picks it up: a skipped job's name expression is shown as raw text
when it references `github.*`, and evaluated when it is a plain literal; a running job's evaluated name was not seen.
Trial PR #1452 closed.

## Dual review of f897bb32b and what changed (2026-12-01)

PII preflight exit 0. `REVIEWED=PR lingolinq/LingoLinq-AAC#1451 at f897bb32b7d7961cbc09160a5d68cb2101d1248d`
- /review-pr (same agent as the code): approve with comments. Medium: the alert job sat under the audit job's header
  comment. Low: two red pushes close together could open two issues.
- Adversarial: ship with conditions, 2 Medium, 4 Low. Checked by me before acting (Traci asked):
  F1 (alert test checks text, not behaviour): CONFIRMED by my own mutants (|| to &&, step if: false, unquoted create
  arguments all passed). F2 (retry tests miss cleanup order; test_wrap's options untested): CONFIRMED by reading the
  tests. F3 (`gh issue list --label` goes through lagging search): NOT verified (gh internals), fixed as a precaution.
  F4 (a cancelled run alerts): CONFIRMED (both gates exit 1 when an input is not success). F5 (no one assigned): design
  gap. F6 (false read-only header, misplaced comment, "a required gate"): CONFIRMED.
Fixed (Traci, go-ahead): see the commit. Alert test: 12 mutants, all caught (was 3 of 8 for the reviewer's). Retry loop:
ordered event log, a cleanup that adds a failure, and "persistence-sync retry wiring" inside the existing pool module
(the pool list is exact-name opt-in, so a new module would have run in main; a spec inside "persistence-sync" runs on
the real retry path with no shard change). Mutant build: results () => [] -> the wiring spec red; no cleanup on hang
-> the two hung order tests red; failures read before cleanup -> the cleanup-failure test red. Final: the retry and
settle tests 18/18; persistence-sync module 180 tests, 0 failed, 0 [RETRY]; all CI script tests and the classifier
tests pass; eslint findings for jasmine.js and persistence-sync-test.js equal their baseline rows.
Follow-up, not done: close the issue automatically when develop goes green again (a job on success).
