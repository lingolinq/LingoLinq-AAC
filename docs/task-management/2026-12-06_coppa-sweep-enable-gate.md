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
  (`app/workers/offboarding_coppa_expiration_worker.rb:44-50`): `.to_s.strip.downcase`, `true`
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
- A decline already schedules export-then-delete at once (`user.rb:943-946`). The sweep is the
  retry for a decline whose export failed (#903 stops deletion on a failed export).
  A decline can only happen before the request's deadline (`user.rb:890-897`), 14 days after the
  start, so a failed export gets daily retries for about 76 days, then drops out of discovery for
  good while the account is still due. CONFIRMED.

### (c) Cross-file claims

- `spec/models/user_org_offboarding_consent_spec.rb:920-929` pins the drop-out ("omits an account
  whose started event has aged past the lookback window"). Changing discovery changes that
  specification; Rule 0.14 needs explicit approval to rewrite it.
- The scheduler step and the assemble step (`:624`) run in the same `deploy` job, so a value
  written to `GITHUB_ENV` by the assemble step is visible to the scheduler step. CONFIRMED.
- The assemble step runs before migrations and every deploy, and already refuses a misplaced
  `APP_SES_EVENTS_QUEUE_URL` with `exit 1` (`:751-760`). CONFIRMED.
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
