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

### Change (9b1655aef)

- `.github/workflows/ci.yml`: `ember-full-serial` gets `name: ${{ github.event_name && 'ember-full-serial' }}`; new job
  `ember-full-serial-docs-only` with the same name, `if:` staging PR and `needs.ember-shard-scope.outputs.run ==
  'false'`, `permissions: {}`, one echo step, no tests. CI runs the new pin test in the script-tests job.
- `scripts/frontend-scope-classifier.test.py`: the new job added to the pinned scope readers (approved).
- `scripts/tests/ci-full-serial-name-test.sh` (new): both names, both conditions, the real job runs the suite, the
  docs-only job runs none, no other job's name contains `ember-full-serial`. Mutants caught (each fails the test):
  plain name `ember-full-serial`; literal expression `${{ 'ember-full-serial' }}`; docs-only job removed (key
  renamed); docs-only condition flipped to `!= 'false'`. All six CI script tests pass locally.

### Trial PR #1472 (draft, same commits on traci/test/ember-full-serial-name-trial)

1. CONFIRMED, develop base at 9b1655aef: both jobs' checks are `github.event_name && 'ember-full-serial'`, skipped.
   No check named `ember-full-serial`.
2. CONFIRMED, retargeted to staging (REST PATCH base=staging; no new run): staging's required checks include
   `ember-full-serial`; check-runs on 9b1655aef with check_name=ember-full-serial: total_count 0. mergeable_state
   blocked (other required checks were also still pending, so the zero count is the evidence, not the state alone).
3. CONFIRMED, pushed 3e69750b0 with base staging: check-runs show `ember-full-serial` in_progress (the real job, name
   evaluated) and one skipped `github.event_name && 'ember-full-serial'` (the docs-only job). The docs-only path itself
   cannot be exercised by a trial (it needs a docs-only diff against staging); it rests on the pins.
