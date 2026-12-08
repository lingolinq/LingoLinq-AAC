# COPPA sweep: what must be true before it is enabled (2026-12-06)

Follow-ups from PR #1389 (merged 2026-12-02, `368e7fe91`) and issue #902. The sweep is still off:
`APP_COPPA_OFFBOARDING_SWEEP_ENABLED` is unset at repository scope and in the production, staging
and dev environments, and neither live scheduler Job carries `COPPA_OFFBOARDING_SWEEP_ENABLED`
(checked 2026-12-01). This PR does not enable it and runs nothing against production.

Scope, as agreed with Traci on 2026-12-06 ("fix them together in one PR"):

1. A scope guard, so a repository- or organization-level value cannot reach production.
2. A committed spec for the deploy steps that carry the setting.
3. Documented turn-on and turn-off steps.
4. A fresh dry run before enabling (an operator step: documented here, not run by this PR).
5. The 90-day discovery lookback, which can drop a declined account out of the sweep for good.

Also: the workflow header's variable list did not name the variable (same lines as item 1).

## Fact sheet

### (a) Where the values are read

- `COPPA_OFFBOARDING_SWEEP_ENABLED` is read only by `OffboardingCoppaExpirationWorker.mode`
  (`app/workers/offboarding_coppa_expiration_worker.rb:41-47`): `.to_s.strip.downcase`, `true`
  runs, `report` dry-runs, anything else is disabled. CONFIRMED.
- The scheduler Job gets it only from the "Deploy scheduler Job" step
  (`.github/workflows/deploy-cloudrun.yml:1308-1323`), which reads
  `vars.APP_COPPA_OFFBOARDING_SWEEP_ENABLED` and passes exactly `true` or `report`. CONFIRMED.
- `vars.X` resolves environment scope first, then repository, then organization. The step cannot
  tell which scope a value came from. CONFIRMED (header `:166-170` states the fallback).
- Sweep discovery: `User.each_expired_offboarding_consent_candidate` (`app/models/user.rb:1124-1138`)
  plucks `user_key` from `parental_consent_offboarding_started` AuditEvents newer than
  `OFFBOARDING_SWEEP_LOOKBACK` (90 days, `:852`), then yields each user whose
  `coppa_offboarding_export_due?` (`:854-869`) is true. Discovery goes through AuditEvent because
  `users.settings` is encrypted. CONFIRMED.

### (b) Every shape

- The GitHub variable: unset/empty; `true`; `report`; anything else (case, whitespace, commas,
  newlines). Writers: an admin, at environment, repository or organization scope.
- Which accounts the sweep can act on: since #1180 (`84d244ed7`, 2026-11-27), only a legacy
  offboarding blob (`settings['coppa']['offboarding']`) whose parent DECLINED and whose
  export-then-delete is not already scheduled or freshly claimed (`user.rb:866-868`).
- Writers of `parental_consent_offboarding_started`: none on develop
  (`grep -rn parental_consent_offboarding_started app lib` finds only the reader and a comment).
  Before #1180 `begin_family_offboarding_consents!` wrote it together with the `offboarding: true`
  blob (`git show 84d244ed7^:app/models/user.rb:639,675-683`). Main still writes it until #1180 is
  released. So after that release the set of events is closed: it can only shrink in relevance.
- A decline already schedules export-then-delete at once (`user.rb:935-938`). The sweep is the
  retry for a decline whose export failed (#903 stops deletion on a failed export).
  A decline can only happen before the request's deadline (`user.rb:884-890`), 14 days after the
  start, so a failed export gets daily retries for about 76 days, then drops out of discovery for
  good while the account is still due. CONFIRMED.

### (c) Cross-file claims

- `spec/models/user_org_offboarding_consent_spec.rb:920-929` pins the drop-out ("omits an account
  whose started event has aged past the lookback window"). Changing discovery changes that
  specification; Rule 0.14 needs explicit approval to rewrite it.
- The scheduler step and the assemble step (`:624`) run in the same `deploy` job, so a value
  written to `GITHUB_ENV` by the assemble step is visible to the scheduler step. CONFIRMED.
- The assemble step runs before migrations and every deploy, and already refuses a misplaced
  `APP_SES_EVENTS_QUEUE_URL` with `exit 1` (`:752-760`). CONFIRMED.
- The existing harness pattern runs real step bash with a stub `gcloud`
  (`spec/config/deploy_cloudrun_offline_shell_env_spec.rb`). The scheduler read-back uses `jq`,
  which `ubuntu-latest` provides. CONFIRMED for the harness; jq on the runner image is ASSUMED
  (standard image contents), not load-bearing for the guard itself.

## Proposal

### Item 1: scope guard

- **A (chosen): the value names its environment.** Accept only `<environment>:report` or
  `<environment>:true`, where `<environment>` must equal the job's `ENV_NAME`. Validate in the
  assemble step (before migrations and any deploy); any other non-empty value fails the run with
  `::error::`, as the SES precedent does. A repository-level `staging:report` then fails the
  production run visibly instead of reaching production. Print the resolved mode as
  `::notice::`, hand it to the scheduler step through `GITHUB_ENV`, and read the landed value back
  from the Job.
- **B: a companion variable** that must equal `ENV_NAME`. Same protection, two variables to keep in
  step. Rejected as more moving parts.
- **C: production only**, like SES. Rejected: a staging dry run is a legitimate use, and a
  repository-level value would still reach production.
- Risk: a deploy now fails on a malformed value instead of warning. Intended: refuse rather than
  skip, so a misplaced value is seen. The format change is safe because the variable is unset
  everywhere.

### Item 5: lookback

- **A (chosen): drop the time bound.** Discovery plucks every `parental_consent_offboarding_started`
  user key. The bound existed to limit a growing audit scan; with no writer left the set is
  closed, and the `(event_type, created_at)` index serves an `event_type`-only filter.
- **B: re-stamp the event while an offboarding is outstanding.** Adds writes and a new failure mode
  to keep a bound that no longer protects anything. Rejected.
- **C: a queryable column on `users`.** A migration for a closed, legacy set. Rejected.
- Test: the pinned example becomes "yields a due account whose started event is older than
  90 days". Mutation that must fail it: restore the `created_at` filter.

### Open questions

- Organization-scope GitHub variables could not be read (403). The guard does not depend on it.

## Progress (2026-12-06)

- **Item 5 done** (`fix(coppa): sweep discovery ...`). Red first: the rewritten example
  ("yields a due account whose started event is older than 90 days", approved by Traci under
  Rule 0.14) failed on the old code with `expected [] to include ...`. Green after dropping the
  bound: 127 examples, 0 failures across `user_org_offboarding_consent_spec.rb`,
  `offboarding_coppa_expiration_worker_spec.rb` and `user_school_handoff_spec.rb`. Falsified:
  restoring a 90-day `created_at` filter turns the example red.
- **Items 1, 2 and the header entry done** (`fix(deploy): the COPPA sweep mode must name its
  environment ...`). Red first: 10 of 12 new examples failed on the old workflow. Green: all 72
  `spec/config/` examples. Falsified with two mutants: accepting any environment's `:report`
  (2 failures) and deleting the read-back (1 failure).
- Trace to the read: the assemble step validates `V_COPPA_OFFBOARDING_SWEEP` and writes
  `SCHEDULER_COPPA_SWEEP_MODE` before any deploy step in the same job; the scheduler step reads
  only `SCHEDULER_COPPA_SWEEP_MODE`; the worker reads `COPPA_OFFBOARDING_SWEEP_ENABLED` on the Job.
- Local runs need `jq` (the scheduler read-back uses it; `ubuntu-latest` has it). This machine has
  none, so a copy unpacked from Ubuntu's own package (`apt-get download jq libjq1 libonig5`,
  `dpkg -x`) was put on PATH for the run. The spec does not skip without jq, on purpose.

Stopped here under Rule 0.13: two self-inflicted errors close together (a verification re-run
after a grep missed the singular "1 example" summary; a `'vars.'` assertion in the new spec that
also matched "env vars." in an existing log line). Both corrected and verified before commit.

## Progress (2026-12-07)

- `docs/INFRASTRUCTURE.md`: new "COPPA offboarding sweep" subsection under "Key environment
  variables": the `<env>:<mode>` format and scope rule, the dry run, turning it on, turning it off.
- `docs/legal/2026-09-22_data-retention.md:93` (draft): the sentence names the `<environment>:<mode>`
  form. `audit-reports/compliance-calendar.json` row `rev-coppa-retention-quarterly`: the
  acceptance criterion that named `User::OFFBOARDING_SWEEP_LOOKBACK` (deleted here) now asks for an
  older-than-90-days due account instead. Register regenerated: hashes only, for those two rows
  (neither attested). Sweep: `docs/legal/2026-08-30_minimum-necessary-privacy-retention-ai-use-counsel-review.md:191`
  (draft memo) still says "90-day lookback"; it describes the code on its own date and is left as a
  listed follow-up, not rewritten.
- Lesson added to `learnings-archive/2026-12.md`.

## PR #1502 (opened 2026-12-07)

- Red-team review of the fix code before push (at `2cbddec15`): 4 findings, checked against the
  code. Fixed in `c652eedb9`: the staging 06 UTC note, the report-mode log hint, the two test
  gaps, the lesson wording. Not fixed, by Traci's decision: a retry cap for an export that keeps
  failing (documented as a precondition to enabling, listed in the PR body).
- Develop merged in (`a4225efec`); the one conflict, in `learnings-archive/2026-12.md`, kept both
  sides.
- Senior-dev `/review-pr` at `888e34348` (PII preflight passed), posted to the PR: approve with
  comments. Its Medium: the mode notice came from the assemble step, but only the scheduler step
  (which runs only when `DEPLOY_WORKER` is `true`) applies the mode. Fixed: the notice now comes
  from the scheduler step after the read-back. Red first (4 examples), green (73 in `spec/config/`),
  falsified by printing it before the check (1 failure).

- Red-team `/adversary-review` at `90c463ffc`: ship, 3 Low findings, all checked and fixed here:
  the mode read-back and notice now run directly after the Job deploy, ahead of the secret and
  BEDROCK checks (a failure there used to hide the mode the Job now runs; red first: the new
  example "reports the mode that landed even when a later check in the step fails"); the notice
  assertions match the exact `(read back): <mode>` line (`include('off')` also matched
  "offboarding"); a spec asserts `APP_ENV_VARS_STATIC` has no COPPA entry; the calendar criterion
  dates the change to the production release carrying #1502, not the month. 75 examples in
  `spec/config/` pass. Organization-scope variables: `total=0` (read 2026-12-07), so the earlier
  403 caveat is settled.

- Narrow red-team pass on the fix commits (`888e34348..ab187cf1c`): OK to push, 2 Low, both
  folded in: a sibling example with a missing secret (a mutant placing the mode check between the
  secret and BEDROCK checks survived before it; with it, 1 failure), and the runbook now says a
  run already in progress finishes in its starting mode, so check and cancel running executions.
  The reorder keeps every exit status (old vs new step run on a stub gcloud).

## What remains

1. Push; post the red-team review; update the PR body.
2. Codex connector review on the final head.
3. Item 4, the production dry run: an operator step after merge and release. Not run.
