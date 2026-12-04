# Scheduler expiry count and optional COPPA sweep mode (PR #1389, 2026-12-01)

Two follow-ups found while verifying KAN-116 ("Production scheduler and the whenever queue never
run"). KAN-116's own issues are closed: #902 (scheduler not invoked after the GCP cutover, closed
2026-10-27) and #964 (whenever queue never drained, closed 2026-11-25). This PR fixes what that
verification surfaced; it does not reopen either.

## 1. The supervisor-request expiry log printed no number (verified)

- Symptom: the 2026-09-13 production dispatch log quoted in #902 reads
  `[expire_stale_supervisor_consent_requests] done:  expired`, with no count.
- Cause: `SupervisorRelationship.expire_stale_requests!` returned the value of
  `expired_pending.find_each { ... }`. In ActiveRecord 7.2 a block-form `find_each` returns `nil`,
  and the scheduler (`lib/tasks/scheduler.rake`) and `SupervisorConsentExpirationWorker` print
  whatever the model returns.
- Fix: count each successful `update!` and return the count. Query, per-record saves and callbacks
  (`before_save generate_defaults` only; no PaperTrail, AuditEvent or notification) are unchanged. A
  mid-batch `update!` failure still raises as before.
- Test: `spec/models/supervisor_relationship_spec.rb`, returns 2 then 0. CI rspec passed.

## 2. The COPPA sweep mode could not survive a deploy (verified)

- `gcloud run jobs deploy --set-env-vars` removes all existing variables first, so a mode set by
  hand on the scheduler Job is erased by the next deploy. That is why the 2026-09-13 dry run (#902)
  had to be a one-off override on `lingolinq-migrate`.
- Fix: the scheduler deploy step reads the optional GitHub variable
  `APP_COPPA_OFFBOARDING_SWEEP_ENABLED` and passes `COPPA_OFFBOARDING_SWEEP_ENABLED` only for exactly
  `true` or `report`. Unset passes nothing (the step's env list is byte-identical to before); any
  other value warns and passes nothing. Web, worker and migrate steps never receive it.
- The value is used only after an exact allowlist match, and the warning does not print it.

## Live state checked 2026-12-01 (read-only)

- `gh variable list`: `APP_COPPA_OFFBOARDING_SWEEP_ENABLED` unset at repository scope and in the
  production, staging and dev environments. Organization scope not readable (403).
- `gcloud run jobs describe`: neither `lingolinq-scheduler` (prod) nor `lingolinq-scheduler-staging`
  (nonprod) carries `COPPA_OFFBOARDING_SWEEP_ENABLED`.
- `gcloud scheduler jobs list`: prod has `lingolinq-scheduler-hourly` (`0 * * * *`, ENABLED);
  nonprod has no trigger, so the staging scheduler Job never runs on its own.

## Compliance doc

`docs/legal/2026-09-22_data-retention.md` (draft, not attested) said the variable is "set nowhere in
this repository". This PR makes that false, so the sentence now names the GitHub variable and tells
the attester to check it at every scope. Sweep: no other `docs/legal/` or `audit-reports/` file names
the variable.

## Reviews

- Senior-dev `/review-pr` and red-team `adversary` passes, 2026-12-01, at `aa8b8412b`: no
  fix-before-merge finding.
- Follow-ups (not in this PR): see the PR body.
