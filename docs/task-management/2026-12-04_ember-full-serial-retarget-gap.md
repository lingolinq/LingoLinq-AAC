# ember-full-serial retarget gap: option A (2026-12-04)

Branch: traci/fix/ember-full-serial-retarget-gap (off origin/develop 298e87e53). Item 1 of
~/ci-speed-handoff/NEXT-SESSION-open-items-2026-12-01.md. Background and the two disproved designs:
2026-12-01_ci-full-serial-alert-retry.md ("Correction" and "Second correction").

## Problem

Staging requires the `ember-full-serial` check. The job runs only on PRs to staging; on a develop PR it is skipped,
and a skipped check named `ember-full-serial` passes the requirement. Retargeting starts no new run, so a develop PR
retargeted to staging can merge without the full serial suite.

## Decision (Traci, 2026-12-04)

Option A: a `name:` expression that references a context, so GitHub shows a skipped job's check under the raw
expression text (seen on #1452 for an expression referencing `github.*`) and a running job's check under the
evaluated name `ember-full-serial`. Prove on a trial PR before merging: (1) on a develop PR the skipped check is not
named `ember-full-serial`; (2) after retargeting to staging, no `ember-full-serial` check exists and the PR is
blocked; (3) after a push with base staging, the running job's check is named `ember-full-serial`.
Docs-only staging PRs (scope classifier run=false) skip the real job and would lose the required check, so a stand-in
job with the same name runs for them. Traci re-approved (Rule 14) adding it to
`test_only_known_jobs_read_the_scope_decision` in scripts/frontend-scope-classifier.test.py.

Learnings consulted: learnings-archive/2026-12.md (CI entries), the 2026-12-01 task log above.

## Log
